"""GDAL command-line adapter; no native Python GDAL bindings needed on Windows.

Handles independent, georeferenced raster files. Sidecar-driven formats and
mosaics still require a dedicated workflow rather than silent acceptance.
"""
import json
import math
import os
import shutil
import subprocess
from pathlib import Path
from pyproj import CRS, Transformer
from api.importer import ImportValidationError

EXTENSIONS = {'.tif', '.tiff', '.ecw', '.jp2', '.img'}


def _limit_env(name, default, minimum, maximum):
    try:
        number = int(os.environ.get(name, str(default)))
    except (ValueError, TypeError):
        number = default
    return max(minimum, min(maximum, number))


def gdal(tool, *args):
    directory = os.environ.get('GDAL_BIN', '').strip()
    exe = str(Path(directory) / (tool + ('.exe' if os.name == 'nt' else ''))) if directory else tool
    try:
        result = subprocess.run([exe, *map(str, args)], capture_output=True, text=True,
                                timeout=(int(os.environ.get('RASTER_GDAL_TIMEOUT_SECONDS', '0')) or None), check=True)
        return result.stdout
    except FileNotFoundError as exc:
        raise ImportValidationError('GDAL not found. Configure GDAL_BIN (for example, QGIS/OSGeo4W bin).') from exc
    except subprocess.TimeoutExpired as exc:
        raise ImportValidationError('Raster processing timed out. Increase RASTER_GDAL_TIMEOUT_SECONDS if appropriate.') from exc
    except subprocess.CalledProcessError as exc:
        message = (exc.stderr or '').lower()
        if 'ecw' in message or 'not recognised as a supported file format' in message or 'not recognized as a supported file format' in message:
            raise ImportValidationError('GDAL cannot open this raster. For ECW, install a compatible licensed ECW GDAL driver.') from exc
        raise ImportValidationError(f'{tool} failed. Verify GDAL support, CRS, source data and disk space.') from exc


def save_upload(upload, path):
    """Disk-stream upload; worker can hardlink an already staged giant raster.

    No total file-size ceiling. Practical limits are available storage, filesystem,
    request chunks and GDAL/GeoServer capabilities.
    """
    if Path(str(upload.name)).suffix.lower() not in EXTENSIONS or upload.size <= 0:
        raise ImportValidationError('Choose a supported nonempty georeferenced raster.')
    path = Path(path)
    source = getattr(upload, 'local_path', None)
    if source is not None:
        source = Path(source)
        if not source.is_file() or source.stat().st_size != upload.size:
            raise ImportValidationError('Source raster is incomplete.')
        try:
            os.link(source, path)  # No second 23 GB file; same-volume NTFS / POSIX.
        except OSError as exc:
            raise ImportValidationError(
                'Cannot hardlink staged raster into project version. Place '
                'RASTER_STORAGE_ROOT and upload staging on the same NTFS volume.'
            ) from exc
    else:
        with path.open('xb') as out:
            for chunk in upload.chunks():
                out.write(chunk)
    if path.stat().st_size != upload.size:
        raise ImportValidationError('Saved source size differs from the uploaded file.')


def inspect_raster(path):
    try:
        # GDAL detects actual content and installed drivers; file extension alone is not enough.
        info = json.loads(gdal('gdalinfo', '-json', path))
        driver = info.get('driverShortName')
        if driver not in {'GTiff', 'ECW', 'JP2OpenJPEG', 'JP2ECW', 'HFA', 'JP2KAK', 'JP2MrSID'}:
            raise ValueError(f'Raster driver {driver or "unknown"} is not enabled for this upload workflow.')
        crs = CRS.from_wkt(info['coordinateSystem']['wkt'])
        gt = info['geoTransform']
        width, height = map(int, info['size'])
        if len(gt) != 6 or not all(math.isfinite(float(x)) for x in gt):
            raise ValueError('Missing or invalid raster geotransform.')
        if width <= 0 or height <= 0:
            raise ValueError('Raster dimensions must be positive.')
        transformer = Transformer.from_crs(crs, 4326, always_xy=True)
        # Sample corners and edge midpoints to cover rotated or projected datasets.
        points = [(x, y) for x in (0, width / 2, width) for y in (0, height / 2, height)]
        coords = [transformer.transform(gt[0] + x*gt[1] + y*gt[2],
                                        gt[3] + x*gt[4] + y*gt[5]) for x,y in points]
        bbox = [min(x for x,y in coords), min(y for x,y in coords),
                max(x for x,y in coords), max(y for x,y in coords)]
        if not all(math.isfinite(v) for v in bbox) or not (-180 <= bbox[0] < bbox[2] <= 180 and -90 <= bbox[1] < bbox[3] <= 90):
            raise ValueError('Invalid geographic extent or missing CRS transformation.')
        bands = info.get('bands') or []
        if not bands:
            raise ValueError('Raster has no bands.')
        return {
            'geometry_type': 'Raster', 'source_crs': crs.to_string()[:160], 'bbox': bbox,
            'field_names': [], 'field_schema': [], 'feature_count': 0,
            'raster': {'driver': driver, 'width': width, 'height': height, 'bands': len(bands),
                       'pixel_size': [math.hypot(gt[1],gt[4]), math.hypot(gt[2],gt[5])],
                       'data_types': [band.get('type') for band in bands],
                       'nodata': [band.get('noDataValue') for band in bands],
                       'color_interpretation': [band.get('colorInterpretation') for band in bands],
                       'overview_count': len(bands[0].get('overviews') or []),
                       'internal_tiling': (info.get('metadata', {}).get('IMAGE_STRUCTURE') or {}).get('LAYOUT')},
        }
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        raise ImportValidationError('Raster must contain valid georeferencing and a CRS. ' + str(exc)) from exc


def optimize(source, output, raster_type='other'):
    # Output preserves source sample values (Float32 DSM/DTM remain numeric, not RGB images).
    gdal('gdal_translate', '-of', 'GTiff', '-co', 'TILED=YES', '-co', 'COMPRESS=DEFLATE',
         '-co', 'BIGTIFF=YES', source, output)
    # Average resampling is appropriate for continuous elevation and orthophoto imagery.
    gdal('gdaladdo', '-r', 'average', output, 2, 4, 8, 16)
    if not Path(output).is_file() or not Path(output).stat().st_size:
        raise ImportValidationError('GDAL did not create the prepared GeoTIFF.')
