"""Project-scoped, private source + prepared raster archive.

Never serves files directly to browsers. A GeoServer WMS coverage is the public display.
No new model is needed: a small *relative* manifest is kept in Layer.publication.
"""
import json
import os
import re
import shutil
from datetime import date
from pathlib import Path
from uuid import uuid4

from django.conf import settings
from django.utils.text import slugify
from api.importer import ImportValidationError

RASTER_TYPES = {
    'dsm': ('dsm', 'Topographic Plan'),
    'dtm': ('dtm', 'Topographic Plan'),
    'drone': ('drone-imagery', 'Drone Imagery'),
    'ortho': ('orthomosaic', 'Drone Imagery'),
    'other': ('other-raster', 'Raster Data'),
}


def is_raster_filename(filename):
    return Path(str(filename or '')).suffix.lower() in {'.tif', '.tiff', '.jp2', '.ecw', '.img'}


def raster_details(project_id, project_name, raster_type, capture_date=''):
    """Validate user metadata and generate safe, deterministic folder components."""
    try:
        project_id = int(project_id)
    except (TypeError, ValueError):
        raise ImportValidationError('Raster upload requires a numeric Project ID.')
    if project_id <= 0:
        raise ImportValidationError('Raster Project ID must be positive.')
    name = str(project_name or '').strip()
    if not name or len(name) > 120 or any(c in name for c in '/\\\x00'):
        raise ImportValidationError('Enter a project name (1–120 characters, no path separators).')
    slug = slugify(name, allow_unicode=True)[:80].strip('-')
    if not slug or slug.casefold() in {'con','prn','aux','nul','com1','com2','lpt1','lpt2'}:
        raise ImportValidationError('Project name cannot be used as a safe directory name.')
    kind = str(raster_type or '').strip().lower()
    if kind not in RASTER_TYPES:
        raise ImportValidationError('Select DSM, DTM, Drone Imagery, Orthomosaic or Other Raster.')
    capture_date = str(capture_date or '').strip()
    if capture_date:
        try:
            if date.fromisoformat(capture_date).isoformat() != capture_date:
                raise ValueError()
        except ValueError:
            raise ImportValidationError('Capture date must use YYYY-MM-DD.')
    if kind == 'drone' and not capture_date:
        raise ImportValidationError('Drone imagery requires a capture date (YYYY-MM-DD).')
    return {'project_id': project_id, 'project_name': name, 'project_slug': slug,
            'raster_type': kind, 'category_directory': RASTER_TYPES[kind][0],
            'group': RASTER_TYPES[kind][1], 'capture_date': capture_date}


def archive_root():
    path = os.environ.get('RASTER_STORAGE_ROOT', '').strip()
    # By default raster data sits beside backend/, not within source-code folders.
    root = Path(path) if path else Path(settings.BASE_DIR).parent / 'raster_data'
    return root.expanduser().resolve()


def assert_project_consistency(details, exclude_layer_id=None):
    """An ID must not silently acquire conflicting names/folders across uploads."""
    from api.models import Layer
    query = Layer.objects.filter(project_id=details['project_id'], geometry_type='Raster')
    if exclude_layer_id:
        query = query.exclude(pk=exclude_layer_id)
    for existing in query.only('publication'):
        saved = (existing.publication or {}).get('raster_storage') or {}
        if saved.get('project_slug') and saved['project_slug'] != details['project_slug']:
            raise ImportValidationError(
                f"Project ID {details['project_id']} is already registered as "
                f"'{saved.get('project_name', saved['project_slug'])}'. Use the same project name."
            )


class RasterArchive:
    """One layer/version under projects/<project-slug>/project-<id>/<type>/<uuid>."""
    def __init__(self, layer, details):
        self.root = archive_root()
        self.details = details
        self.version = int(layer.version) + (1 if layer.pk and layer.publication else 0)
        self.folder = (self.root / 'projects' / details['project_slug'] /
                       f"project-{details['project_id']}" / details['category_directory'] /
                       str(layer.pk) / f'v{self.version:04d}')
        self.stage = self.folder.parent / ('.incoming-' + uuid4().hex)
        self.committed = False

    def __enter__(self):
        try:
            if self.folder.exists():
                raise ImportValidationError('Raster version folder already exists; publication stopped.')
            self.stage.mkdir(parents=True, exist_ok=False)
        except OSError as exc:
            raise ImportValidationError('Cannot create raster project directory; check RASTER_STORAGE_ROOT permissions and disk space.') from exc
        return self

    def source(self, original_name):
        # The source name is never used as a directory component.
        return self.stage / ('source' + Path(original_name).suffix.lower())

    @property
    def optimized(self):
        return self.stage / 'published.tif'

    def prepare_for_publication(self):
        """Finalize path before GeoServer references it (no intermediate file path)."""
        if self.folder.exists():
            raise ImportValidationError('Raster version folder already exists.')
        try:
            self.stage.rename(self.folder)
        except OSError as exc:
            raise ImportValidationError('Could not finalize raster folder before GeoServer publishing.') from exc
        self.committed = True
        return self.folder / 'published.tif'

    def commit(self, source, meta, publication):
        """Write manifest after GeoServer verifies the stable prepared file."""
        if not self.committed or not self.folder.exists():
            raise ImportValidationError('Raster archive must be prepared before publication.')
        manifest = {
            **{key: self.details[key] for key in ('project_id','project_name','project_slug','raster_type','capture_date')},
            'original_filename': meta['source_filename'],
            'source_relative': (self.folder.relative_to(self.root) / source.name).as_posix(),
            'prepared_relative': (self.folder.relative_to(self.root) / 'published.tif').as_posix(),
            'version': self.version,
            'raster': meta['raster'],
            'geoserver': {key: publication.get(key) for key in ('workspace','store','name','kind')},
        }
        (self.folder / 'metadata.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
        # Only relative paths are exposed through the API; never the host disk path.
        return {key: manifest[key] for key in ('project_id','project_name','project_slug','raster_type','capture_date',
                                                'source_relative','prepared_relative','version')}

    def __exit__(self, error_type, error, trace):
        if self.stage.exists():
            shutil.rmtree(self.stage, ignore_errors=True)
        # If the database or GeoServer verification failed after commit,
        # do not leave an orphan version in the archive.
        if error_type is not None and self.committed and self.folder.exists():
            shutil.rmtree(self.folder, ignore_errors=True)
        return False
