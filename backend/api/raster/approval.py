"""Automatically started, approval-gated raster inspection and WMS publication.

A job is a *per-upload* subprocess, not a manually serviced queue. Files stay
on disk and no raster data is stored in PostgreSQL. Local-only API security is
provided by LargeRasterUploadViews (production requires real auth/CSRF).
"""
import logging
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from django.conf import settings

from api import large_raster_jobs as jobs
from api.geoserver import GeoServer, PublishError
from api.importer import ImportValidationError
from api.raster import inspect_raster, optimize
from api.raster_storage import archive_root, assert_project_consistency, raster_details

logger = logging.getLogger(__name__)


def _manifest_change(upload_id, **updates):
    path = jobs._session_file(upload_id)
    with jobs._lock(path):
        record = jobs.load(upload_id)
        record.update(updates)
        record['updated_at'] = jobs._now()
        jobs._atomic_save(path, record)
        return record


def start_phase(upload_id, phase):
    """Spawn one isolated one-shot command; no persistent manual worker.

    Redirect worker output to a local file for diagnostics. Never start lengthy
    GDAL/GeoServer subprocesses inside the HTTP request or Django autoreloader.
    """
    if phase not in {'inspect', 'publish'}:
        raise ValueError('Invalid raster processing phase.')
    root = Path(settings.BASE_DIR)
    command = [sys.executable, str(root / 'manage.py'), 'raster_approval_job',
               '--upload-id', str(upload_id), '--phase', phase,
               '--settings=' + os.environ.get('DJANGO_SETTINGS_MODULE', 'server.settings.local')]
    logs = archive_root() / 'job_logs'
    logs.mkdir(parents=True, exist_ok=True)
    output_path = logs / f'{upload_id}-{phase}.log'
    try:
        with output_path.open('ab') as output:
            flags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
            process = subprocess.Popen(command, cwd=str(root), stdin=subprocess.DEVNULL,
                                       stdout=output, stderr=subprocess.STDOUT,
                                       close_fds=True, creationflags=flags)
        _manifest_change(upload_id, worker_pid=process.pid)
    except (OSError, ValueError) as exc:
        _manifest_change(upload_id, state='failed', failed_phase=phase,
                         error='Could not start the automatic raster job. Check Python and backend permissions.')
        logger.exception('Could not start raster job %s / %s', upload_id, phase)
        raise ImportValidationError('Could not start automatic raster inspection/publication.') from exc


def inspect(upload_id):
    record = jobs.load(upload_id)
    if record['state'] != 'inspecting':
        return
    try:
        source = jobs._staged_location(record)
        if not source.is_file() or source.stat().st_size != record['size']:
            raise ImportValidationError('Uploaded raster is incomplete or missing.')
        meta = inspect_raster(source)  # gdalinfo metadata, not an all-pixel integrity scan
        raster = meta['raster']
        is_tiff = source.suffix.lower() in {'.tif', '.tiff'} and raster['driver'] == 'GTiff'
        warnings = []
        if not raster.get('overview_count'):
            warnings.append('No raster overviews detected. Rendering may be slower at small scales.')
        if not is_tiff:
            warnings.append('GDAL GeoTIFF conversion is required before GeoServer publication.')
        warnings.append('Inspection validates metadata and georeferencing, not every pixel of a large raster.')
        report = {
            'filename': record['filename'], 'file_size_bytes': source.stat().st_size,
            'driver': raster['driver'], 'source_crs': meta['source_crs'], 'bbox': meta['bbox'],
            'width': raster['width'], 'height': raster['height'],
            'bands': raster['bands'], 'data_types': raster['data_types'],
            'nodata': raster['nodata'], 'color_interpretation': raster['color_interpretation'],
            'pixel_size': raster['pixel_size'], 'overview_count': raster.get('overview_count', 0),
            'internal_tiling': raster.get('internal_tiling'),
            'requires_conversion': not is_tiff,
            'recommended_action': 'Convert to GeoTIFF using GDAL' if not is_tiff else
                ('Optimize (optional)' if not raster.get('overview_count') else 'Publish original GeoTIFF'),
            'warnings': warnings,
        }
        _manifest_change(upload_id, state='awaiting_approval', report=report,
                         source_size=source.stat().st_size, source_mtime_ns=source.stat().st_mtime_ns,
                         error='', failed_phase='')
    except Exception as exc:
        _failed(upload_id, exc, 'inspect')


def _safe_filename(name):
    name = re.sub(r'[^A-Za-z0-9_]+', '_', str(name).strip()).strip('_')
    return (name if name and name[0].isalpha() else 'raster_' + name)[:48]


def publish(upload_id):
    record = jobs.load(upload_id)
    if record['state'] != 'publishing':
        return
    final = archive_root() / 'published_rasters' / f'{record["id"]}.tif'
    source = jobs._staged_location(record)
    gs = None
    publication = None
    moved = False
    created_output = False
    saved_layer = None
    try:
        from api.models import Layer
        from api.publishing import apply_metadata, verify
        from .views.common import apply_settings
        if not source.is_file() or source.stat().st_size != record['source_size'] or \
                source.stat().st_mtime_ns != record['source_mtime_ns']:
            raise ImportValidationError('Uploaded raster changed after inspection. Reinspect before publication.')
        details = raster_details(record['project_id'], record['project_name'],
                                 record['raster_type'], record.get('capture_date', ''))
        assert_project_consistency(details)
        if Layer.objects.filter(name__iexact=record['name'], project_id=record['project_id']).exists():
            raise ImportValidationError('This project already has a published layer with this name.')
        final.parent.mkdir(parents=True, exist_ok=True)
        if final.exists():
            raise ImportValidationError('A published raster already uses this upload identifier.')
        need_convert = bool(record['report']['requires_conversion'] or record.get('optimize_requested'))
        if need_convert:
            # Large conversion writes directly on the raster storage disk. No
            # redundant project copy and no memory-sized byte buffers.
            optimize(source, final, raster_type=details['raster_type'])
            created_output = True
        else:
            # Same-volume atomic move of the already validated GeoTIFF.
            os.replace(source, final)
            moved = True
        meta = inspect_raster(final)
        if meta['raster']['driver'] != 'GTiff':
            raise ImportValidationError('GeoServer publication requires a prepared GeoTIFF.')
        layer = Layer(name=record['name'], project_id=details['project_id'],
                      group=details['group'], is_visible=True,
                      show_attributes=False, show_popup=False, show_labels=False)
        apply_settings(layer, record['configuration'])
        layer.show_attributes = layer.show_popup = layer.show_labels = False
        apply_metadata(layer, meta, record['filename'])
        layer_name = _safe_filename(record['name']) + '_' + layer.pk.hex[:8]
        gs = GeoServer()
        publication = gs.publish('wms', final, layer_name=layer_name,
                                 title=record['name'], external_raster=True)
        verify(gs, publication, meta)
        publication.update({
            'managed': True, 'raster': meta['raster'],
            'raster_storage': {
                'project_id': details['project_id'], 'project_name': details['project_name'],
                'project_slug': details['project_slug'], 'raster_type': details['raster_type'],
                'capture_date': details['capture_date'], 'mode': 'approved_upload',
                'version': 1, 'prepared_relative': final.relative_to(archive_root()).as_posix(),
                'original_filename': record['filename'],
            }
        })
        layer.publication = publication
        layer.save()
        saved_layer = layer
        _manifest_change(upload_id, state='published', layer_id=str(layer.pk), error='')
        # Delete the temporary copy only after success and save.
        shutil.rmtree(source.parent, ignore_errors=True)
    except Exception as exc:
        if saved_layer is not None:
            try:
                saved_layer.delete()
            except Exception:
                logger.exception('Could not remove incomplete catalog entry: %s', upload_id)
        if publication and gs:
            gs.discard(publication)
        # Restore source for retry/reinspection; never discard unique uploaded data.
        if moved and final.exists() and not source.exists():
            try:
                source.parent.mkdir(parents=True, exist_ok=True)
                os.replace(final, source)
            except OSError:
                logger.exception('Could not restore original after publication failure: %s', upload_id)
        elif created_output and final.exists():
            final.unlink(missing_ok=True)
        _failed(upload_id, exc, 'publish')


def _failed(upload_id, exc, phase):
    logger.exception('Raster %s failed for %s', phase, upload_id)
    # Explicit importer/GeoServer validation messages are safe; generic errors
    # stay in the job log rather than leaking server paths or traceback to UI.
    safe = str(exc) if isinstance(exc, (ImportValidationError, PublishError)) else \
        'Raster task failed. Check the backend job log for details.'
    _manifest_change(upload_id, state='failed', failed_phase=phase, error=safe[:300])
