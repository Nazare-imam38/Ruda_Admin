"""Direct, non-queued raster registration for the isolated GIS Automation Lab.

Two workflows:
1. Publish an existing, project-scoped, server-side GeoTIFF via GeoServer REST.
2. Register a raster coverage already published in our GeoServer workspace.

No 23 GB browser upload, duplicate copy, or mandatory GDAL translate. Both routes
verify a real WMS response before creating a Layer registry entry.
"""
import math
import os
import re
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlparse

from django.conf import settings

from api.geoserver import GeoServer, PublishError
from api.importer import ImportValidationError
from api.models import Layer
from api.publishing import apply_metadata, verify
from api.raster_storage import (
    archive_root, assert_project_consistency, raster_details,
)

ALLOWED_EXTENSIONS = {'.tif', '.tiff'}  # GeoServer direct GeoTIFF coverage store
MAX_DISCOVERED = 250
LAYER_NAME_RE = re.compile(r'[A-Za-z][A-Za-z0-9_]{0,59}\Z')


def project_directory(details):
    """The only project subtree from which a file may be registered."""
    from api.raster_storage import RASTER_TYPES
    return (archive_root() / 'projects' / details['project_slug'] /
            f"project-{details['project_id']}" / RASTER_TYPES[details['raster_type']][0]).resolve()


def server_file(details, relative_path):
    """Resolve an approved central server file (or a legacy project file) safely."""
    if not isinstance(relative_path, str) or not relative_path or len(relative_path) > 1024:
        raise ImportValidationError('Select an existing GeoTIFF from the project raster folder.')
    if '\\' in relative_path or ':' in relative_path or '\x00' in relative_path:
        raise ImportValidationError('Server raster paths must be relative forward-slash paths.')
    path = PurePosixPath(relative_path)
    if path.is_absolute() or any(part in ('.', '..') or part.startswith('.') for part in path.parts):
        raise ImportValidationError('Invalid server raster path.')
    root = archive_root()
    approved = [root / 'server_files', root / 'published_rasters', project_directory(details)]
    try:
        resolved = (root / Path(*path.parts)).resolve(strict=True)
        if not any(resolved.is_relative_to(folder.resolve()) for folder in approved):
            raise ValueError('Raster is outside approved directories.')
    except (OSError, RuntimeError, ValueError) as exc:
        raise ImportValidationError('Raster must be inside the central server_files/published_rasters directory or the legacy project folder.') from exc
    if not resolved.is_file() or resolved.suffix.lower() not in ALLOWED_EXTENSIONS or resolved.stat().st_size <= 0:
        raise ImportValidationError('Direct GeoServer publication requires a nonempty GeoTIFF (.tif or .tiff).')
    return resolved


def discover_files(details):
    """Browse approved shared raster folders without requiring project archives."""
    root = archive_root()
    roots = [root / 'server_files', root / 'published_rasters', project_directory(details)]
    files = []
    visited = 0
    for folder in roots:
        if not folder.is_dir():
            continue
        for current, directories, names in os.walk(folder, followlinks=False):
            directories[:] = [d for d in sorted(directories)
                              if not d.startswith('.') and not (Path(current) / d).is_symlink()]
            for name in sorted(names):
                visited += 1
                if visited > 10000 or len(files) >= MAX_DISCOVERED:
                    return files
                if name.startswith('.') or Path(name).suffix.lower() not in ALLOWED_EXTENSIONS:
                    continue
                entry = Path(current) / name
                try:
                    relative = entry.relative_to(root).as_posix()
                    checked = server_file(details, relative)
                except (ImportValidationError, OSError):
                    continue
                files.append({'relative_path': relative, 'filename': name,
                              'size_bytes': checked.stat().st_size})
    return files


def _check_name(name, project_id):
    name = str(name or '').strip()
    if not 1 <= len(name) <= 120:
        raise ImportValidationError('Layer name must contain 1–120 characters.')
    if Layer.objects.filter(project_id=project_id, name__iexact=name).exists():
        raise ImportValidationError('This project already contains a layer with that name.')
    return name


def _display_options(data):
    try:
        opacity = float(data.get('raster_opacity', 1))
    except (ValueError, TypeError) as exc:
        raise ImportValidationError('Raster opacity must be between 0 and 1.') from exc
    if not math.isfinite(opacity) or not 0 <= opacity <= 1:
        raise ImportValidationError('Raster opacity must be between 0 and 1.')
    visibility = data.get('is_visible', True)
    if not isinstance(visibility, bool):
        raise ImportValidationError('Raster visibility must be true or false.')
    return opacity, visibility


def _new_layer(name, details, opacity, visibility):
    layer = Layer(name=name, group=details['group'], project_id=details['project_id'],
                  is_visible=visibility, show_attributes=False, show_popup=False,
                  show_labels=False, attribute_fields=[], popup_fields=[])
    layer.style = {**(layer.style or {}), 'raster_opacity': opacity}
    return layer


def _storage_manifest(details, source, mode, version=1):
    return {'project_id': details['project_id'], 'project_name': details['project_name'],
            'project_slug': details['project_slug'], 'raster_type': details['raster_type'],
            'capture_date': details['capture_date'], 'mode': mode, 'version': version,
            'source_relative': source, 'prepared_relative': source}


def publish_server_geotiff(data):
    details = raster_details(data.get('project_id'), data.get('project_name'),
                             data.get('raster_type'), data.get('capture_date', ''))
    assert_project_consistency(details)
    name = _check_name(data.get('name'), details['project_id'])
    opacity, visibility = _display_options(data)
    source = server_file(details, data.get('relative_path'))
    # GeoServer checks that this really is a usable GeoTIFF during coverage
    # creation. No GDAL conversion, memory-heavy scan or file duplication.
    layer = _new_layer(name, details, opacity, visibility)
    gs = GeoServer()
    publication = None
    try:
        safe_name = re.sub(r'[^A-Za-z0-9_]+', '_', name).strip('_')
        if not safe_name or not safe_name[0].isalpha():
            safe_name = 'raster_' + safe_name
        safe_name = safe_name[:48] + '_' + layer.pk.hex[:8]
        publication = gs.publish('wms', source, layer_name=safe_name, title=name, external_raster=True)
        meta = _coverage_metadata(gs, publication['store'], publication['name'])
        verify(gs, publication, meta)
        apply_metadata(layer, meta, source.name)
        publication['managed'] = True
        publication['raster'] = meta['raster']
        publication['raster_storage'] = _storage_manifest(
            details, source.relative_to(archive_root()).as_posix(), 'existing_server_file')
        layer.publication = publication
        layer.save()
        return layer
    except Exception:
        if publication:
            gs.discard(publication)
        raise


def _existing_coverage(gs, coverage_name):
    """Inspect a published raster in the configured workspace; never follow arbitrary hrefs."""
    if not isinstance(coverage_name, str) or not LAYER_NAME_RE.fullmatch(coverage_name):
        raise ImportValidationError('Enter a valid GeoServer coverage name (letters, digits, underscore).')
    ws = gs.workspace
    layer_data = gs.json(gs.request('GET', f'/rest/layers/{ws}:{coverage_name}.json'))
    resource = (layer_data.get('layer') or {}).get('resource') or {}
    href = resource.get('href', '')
    parsed = urlparse(href)
    # Extract store ID only from a coverage REST resource path. No URL is fetched.
    expected = f'/rest/workspaces/{ws}/coveragestores/'
    path = unquote(parsed.path)
    if expected not in path:
        raise ImportValidationError('Selected GeoServer layer is not a raster coverage in the configured workspace.')
    tail = path.split(expected, 1)[1].split('/')
    if len(tail) < 3 or tail[1] != 'coverages' or not LAYER_NAME_RE.fullmatch(tail[0]):
        raise ImportValidationError('Unable to determine the existing GeoServer coverage store.')
    store = tail[0]
    if tail[2].removesuffix('.json') != coverage_name:
        raise ImportValidationError('GeoServer coverage reference does not match the selected name.')
    meta = _coverage_metadata(gs, store, coverage_name)
    pub = {'kind': 'wms', 'workspace': ws, 'store': store, 'name': coverage_name,
           'collection': 'coveragestores', 'external_raster': True,
           'managed': False, 'source': 'existing_geoserver'}
    return pub, meta


def _coverage_metadata(gs, store, coverage_name):
    coverage = gs.json(gs.request(
        'GET', f'/rest/workspaces/{gs.workspace}/coveragestores/{store}/coverages/{coverage_name}.json'
    )).get('coverage') or {}
    raw = coverage.get('latLonBoundingBox') or {}
    try:
        bbox = [float(raw[key]) for key in ('minx', 'miny', 'maxx', 'maxy')]
    except (KeyError, ValueError, TypeError) as exc:
        raise ImportValidationError('GeoServer coverage has no valid WGS84 bounds.') from exc
    if (not all(math.isfinite(n) for n in bbox) or not
            (-180 <= bbox[0] < bbox[2] <= 180 and -90 <= bbox[1] < bbox[3] <= 90)):
        raise ImportValidationError('GeoServer coverage bounds are invalid.')
    return {'geometry_type': 'Raster', 'source_crs': str(coverage.get('srs') or 'Unknown')[:160],
            'field_names': [], 'field_schema': [], 'feature_count': 0,
            'bbox': bbox, 'raster': {'driver': 'GeoServer GeoTIFF / coverage'}}


def register_existing_coverage(data):
    details = raster_details(data.get('project_id'), data.get('project_name'),
                             data.get('raster_type'), data.get('capture_date', ''))
    assert_project_consistency(details)
    name = _check_name(data.get('name'), details['project_id'])
    opacity, visibility = _display_options(data)
    gs = GeoServer()
    publication, meta = _existing_coverage(gs, data.get('coverage_name'))
    # Verify the actual WMS output before declaring the layer registered.
    verify(gs, publication, meta)
    layer = _new_layer(name, details, opacity, visibility)
    apply_metadata(layer, meta, publication['name'] + ' (GeoServer)')
    publication['raster'] = meta['raster']
    publication['raster_storage'] = _storage_manifest(details, '', 'existing_geoserver')
    layer.publication = publication
    layer.save()
    return layer
