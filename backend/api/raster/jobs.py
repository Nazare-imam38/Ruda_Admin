"""Resumable, disk-backed raster transfers with automatic GDAL approval workflow.

No Django database migrations. File-backed session manifests survive server restarts.
Files never enter PostgreSQL; only successfully published Layer metadata does.
This module is enabled only for LOCAL loopback requests in the separate GIS lab.
"""
import hashlib
import hmac
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from api.importer import ImportValidationError
from api.raster_storage import archive_root, raster_details, is_raster_filename

CHUNK_BYTES = 32 * 1024 * 1024
MIN_FREE_BYTES = 512 * 1024 * 1024  # Reserve space for system and metadata; not a dataset size limit.


def _dirs():
    root = archive_root()
    return root / 'upload_sessions', root / 'projects'


def _session_file(upload_id):
    try:
        identifier = str(UUID(str(upload_id)))
    except (TypeError, ValueError, AttributeError) as exc:
        raise ImportValidationError('Invalid raster upload ID.') from exc
    return _dirs()[0] / (identifier + '.json')


def _atomic_save(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.writing-' + uuid4().hex)
    try:
        temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def _now():
    return datetime.now(timezone.utc).isoformat()


def _lock(path):
    """Cross-process advisory lock; OS releases it automatically on crashes.

    Unlike an O_EXCL lockfile this cannot permanently block uploads when a
    Python worker terminates during an interrupted 23 GB transfer.
    """
    from contextlib import contextmanager

    @contextmanager
    def exclusive():
        lock_path = path.with_suffix('.lock')
        lock_path.parent.mkdir(parents=True, exist_ok=True)
        with lock_path.open('a+b') as lock_file:
            if lock_path.stat().st_size == 0:
                lock_file.write(b'0')
                lock_file.flush()
            lock_file.seek(0)
            try:
                if os.name == 'nt':
                    import msvcrt
                    msvcrt.locking(lock_file.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as exc:
                raise ImportValidationError('Upload is busy; retry shortly.') from exc
            try:
                yield
            finally:
                lock_file.seek(0)
                if os.name == 'nt':
                    msvcrt.locking(lock_file.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)

    return exclusive()


def _staged_location(record):
    """New uploads use central temporary staging; old sessions remain accessible.

    `staging_layout` is recorded by the server, never accepted from the browser.
    This preserves 8+ GB uploads made before the workflow was upgraded.
    """
    extension = Path(record['filename']).suffix.lower()
    if not is_raster_filename(record['filename']):
        raise ImportValidationError('Invalid staged raster extension.')
    if record.get('staging_layout') == 'central':
        return archive_root() / '.staging' / record['id'] / ('source' + extension)
    details = raster_details(record['project_id'], record['project_name'],
                             record['raster_type'], record.get('capture_date', ''))
    return (_dirs()[1] / details['project_slug'] / f"project-{details['project_id']}" /
            '_incoming' / record['id'] / ('source' + extension))


def _remaining(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    return shutil.disk_usage(path.parent).free


def _validate_metadata(metadata):
    if not isinstance(metadata, dict):
        raise ImportValidationError('Raster upload metadata must be a JSON object.')
    filename = Path(str(metadata.get('filename') or '')).name
    if filename != metadata.get('filename') or not is_raster_filename(filename):
        raise ImportValidationError('Choose a supported raster filename without a directory path.')
    name = str(metadata.get('name') or '').strip()
    if not 1 <= len(name) <= 120:
        raise ImportValidationError('Layer name must be 1–120 characters.')
    try:
        size = int(metadata['size'])
    except (KeyError, TypeError, ValueError) as exc:
        raise ImportValidationError('A positive raster file size is required.') from exc
    if size <= 0:
        raise ImportValidationError('Raster file size must be positive.')
    details = raster_details(metadata.get('project_id'), metadata.get('project_name'),
                             metadata.get('raster_type'), metadata.get('capture_date', ''))
    config = metadata.get('configuration', {})
    if not isinstance(config, dict) or {'name','group','project_id','relationship'} & set(config):
        raise ImportValidationError('Invalid raster display configuration.')
    # Raster layers never permit vector popup/attribute/labels.
    if not isinstance(config.get('style', {}), dict):
        raise ImportValidationError('Raster style must be an object.')
    config = {'style': {'raster_opacity': float((config.get('style') or {}).get('raster_opacity', 1))},
              'is_visible': bool(config.get('is_visible', True)),
              'show_attributes': False, 'show_labels': False, 'show_popup': False}
    if not (0 <= config['style']['raster_opacity'] <= 1):
        raise ImportValidationError('Raster opacity must be between 0 and 1.')
    return dict(id=str(uuid4()), staging_layout='central', filename=filename, size=size, name=name,
                configuration=config, state='uploading', created_at=_now(), updated_at=_now(),
                error='', layer_id='', **{k: details[k] for k in ('project_id','project_name','raster_type','capture_date')})


def create_session(metadata):
    record = _validate_metadata(metadata)
    from api.models import Layer
    if Layer.objects.filter(name__iexact=record['name'], project_id=record['project_id']).exists():
        raise ImportValidationError('This project already has a layer with that name.')
    target = _staged_location(record)
    target.parent.mkdir(parents=True, exist_ok=False)
    try:
        with target.open('xb'):
            pass
        _atomic_save(_session_file(record['id']), record)
        return status(record)
    except Exception:
        shutil.rmtree(target.parent, ignore_errors=True)
        raise


def load(upload_id):
    path = _session_file(upload_id)
    try:
        record = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        raise ImportValidationError('Raster upload session not found.') from exc
    if record.get('id') != str(UUID(str(upload_id))):
        raise ImportValidationError('Invalid raster session manifest.')
    return record


def status(record):
    file_path = _staged_location(record)
    if record['state'] == 'uploading':
        received = file_path.stat().st_size if file_path.exists() else 0
    else:
        received = record['size']
    return {'upload_id': record['id'], 'filename': record['filename'], 'size': record['size'],
            'uploaded_bytes': received, 'chunk_size': CHUNK_BYTES, 'state': record['state'],
            'project_id': record['project_id'], 'project_name': record['project_name'],
            'raster_type': record['raster_type'], 'error': record.get('error', ''),
            'layer_id': record.get('layer_id') or None,
            'report': record.get('report'), 'failed_phase': record.get('failed_phase', ''),
            'optimize_requested': bool(record.get('optimize_requested', False))}


def _worker_alive(pid):
    """Check a worker without terminating it (important on Windows)."""
    try:
        pid = int(pid)
        if pid <= 0:
            return False
        if os.name == 'nt':
            import ctypes
            from ctypes import wintypes
            kernel = ctypes.WinDLL('kernel32', use_last_error=True)
            kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            kernel.OpenProcess.restype = wintypes.HANDLE
            kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
            kernel.GetExitCodeProcess.restype = wintypes.BOOL
            kernel.CloseHandle.argtypes = [wintypes.HANDLE]
            kernel.CloseHandle.restype = wintypes.BOOL
            handle = kernel.OpenProcess(0x1000, False, pid)  # QUERY_LIMITED_INFORMATION
            if not handle:
                return None if ctypes.get_last_error() == 5 else False
            try:
                code = wintypes.DWORD()
                if not kernel.GetExitCodeProcess(handle, ctypes.byref(code)):
                    return None
                return code.value == 259  # STILL_ACTIVE
            finally:
                kernel.CloseHandle(handle)
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except (PermissionError, OSError, ValueError):
        return None
    except TypeError:
        return False


def checked_status(upload_id):
    """Surface an unexpectedly terminated subprocess instead of polling forever."""
    path = _session_file(upload_id)
    with _lock(path):
        record = load(upload_id)
        if record['state'] in ('inspecting', 'publishing'):
            try:
                stamp = datetime.fromisoformat(record['updated_at'])
                age = (datetime.now(timezone.utc) - stamp).total_seconds()
            except (TypeError, ValueError):
                age = 0
            if age > 45 and _worker_alive(record.get('worker_pid')) is False:
                record.update(state='failed', failed_phase='inspect' if record['state']=='inspecting' else 'publish',
                              error='The automatic raster task stopped unexpectedly. Review the job log and retry inspection.',
                              updated_at=_now())
                _atomic_save(path, record)
        return status(record)


def append_chunk(upload_id, offset, stream, content_length, expected_sha256):
    path = _session_file(upload_id)
    with _lock(path):
        record = load(upload_id)
        if record['state'] != 'uploading':
            raise ImportValidationError('This raster upload is not accepting more chunks.')
        target = _staged_location(record)
        expected_offset = target.stat().st_size
        if offset != expected_offset:
            raise ImportValidationError(f'Chunk offset mismatch. Server has {expected_offset} bytes.')
        if not 0 < content_length <= CHUNK_BYTES or offset + content_length > record['size']:
            raise ImportValidationError('Invalid chunk length or offset.')
        if _remaining(target) < content_length + MIN_FREE_BYTES:
            raise ImportValidationError('Insufficient free disk space to store the next raster chunk.')
        if not isinstance(expected_sha256, str) or len(expected_sha256) != 64 or any(c not in '0123456789abcdef' for c in expected_sha256.lower()):
            raise ImportValidationError('A valid X-Chunk-SHA256 header is required.')
        received = 0
        digest = hashlib.sha256()
        try:
            with target.open('ab') as out:
                while received < content_length:
                    chunk = stream.read(min(1024 * 1024, content_length - received))
                    if not chunk:
                        raise ImportValidationError('Chunk ended before the advertised Content-Length.')
                    out.write(chunk)
                    digest.update(chunk)
                    received += len(chunk)
                if not hmac.compare_digest(digest.hexdigest(), expected_sha256.lower()):
                    raise ImportValidationError('Chunk checksum mismatch. Retry this chunk.')
                out.flush()
                os.fsync(out.fileno())
        except Exception:
            # Protect resumability when a connection drops mid-chunk.
            with target.open('r+b') as out:
                out.truncate(expected_offset)
            raise
        record['updated_at'] = _now()
        _atomic_save(path, record)
        return status(record)


def finish(upload_id):
    """Immediately start GDAL metadata inspection after the last upload chunk.

    Existing legacy queued sessions can enter this flow without re-uploading.
    """
    path = _session_file(upload_id)
    with _lock(path):
        record = load(upload_id)
        if record['state'] in ('inspecting', 'awaiting_approval', 'publishing', 'published'):
            return status(record)
        if record['state'] not in ('uploading', 'queued'):
            raise ImportValidationError('Upload cannot be finalized in its current state.')
        target = _staged_location(record)
        if not target.exists() or target.stat().st_size != record['size']:
            raise ImportValidationError('Raster upload is incomplete. Resume the transfer.')
        record['state'], record['updated_at'] = 'inspecting', _now()
        record['error'] = ''
        _atomic_save(path, record)
    from api.raster_approval import start_phase
    start_phase(upload_id, 'inspect')
    return status(load(upload_id))


def reinspect(upload_id):
    """Explicit recovery for legacy queued and failed uploads; no retransfer."""
    path = _session_file(upload_id)
    with _lock(path):
        record = load(upload_id)
        if record['state'] not in ('queued', 'failed'):
            raise ImportValidationError('Only queued or failed rasters can be reinspected.')
        target = _staged_location(record)
        final = archive_root() / 'published_rasters' / f"{record['id']}.tif"
        if record['state'] == 'failed' and not target.exists() and final.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(final, target)
        if not target.exists() or target.stat().st_size != record['size']:
            raise ImportValidationError('Transferred raster is missing or incomplete.')
        record.update(state='inspecting', error='', failed_phase='', report=None, updated_at=_now())
        _atomic_save(path, record)
    from api.raster_approval import start_phase
    start_phase(upload_id, 'inspect')
    return status(load(upload_id))


def approve(upload_id, optimize_requested=False):
    path = _session_file(upload_id)
    with _lock(path):
        record = load(upload_id)
        if record['state'] != 'awaiting_approval' or not isinstance(record.get('report'), dict):
            raise ImportValidationError('Review and approve a successful GDAL report before publication.')
        if not isinstance(optimize_requested, bool):
            raise ImportValidationError('Optimize preference must be true or false.')
        record.update(state='publishing', optimize_requested=optimize_requested,
                      updated_at=_now(), error='')
        _atomic_save(path, record)
    from api.raster_approval import start_phase
    start_phase(upload_id, 'publish')
    return status(load(upload_id))


def cancel(upload_id):
    path = _session_file(upload_id)
    with _lock(path):
        record = load(upload_id)
        if record['state'] not in ('uploading', 'queued', 'failed', 'awaiting_approval'):
            raise ImportValidationError('Cannot cancel a raster while it is being inspected or published.')
        shutil.rmtree(_staged_location(record).parent, ignore_errors=True)
        path.unlink(missing_ok=True)


