"""File-based GeoServer publishing for the local lab. Server credentials never reach React."""
import io
import logging
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import re
import zipfile
import xml.etree.ElementTree as ET
from uuid import uuid4
from urllib.parse import quote
import requests
from .importer import get_archive_files


logger = logging.getLogger(__name__)


class PublishError(ValueError):
    pass


def _geoserver_failure_hint(method, path, status, response_body):
    """Classify GeoServer errors without exposing its filesystem or credentials."""
    body = (response_body or '').lower()[:12000]
    if status == 400 and '/external.geotiff' in path:
        if any(token in body for token in (
            'failed to locate the input file', 'file not found', 'no such file',
            'does not exist', 'not found', 'cannot find', 'could not find',
            'access denied', 'permission denied', 'not permitted',
        )):
            return ('GeoServer cannot access the external GeoTIFF path. '
                    'Confirm the raster path as seen by GeoServer, the service account read permissions, '
                    'and GEOSERVER_RASTER_SHARED_ROOT if GeoServer uses a different filesystem root.')
        if any(token in body for token in (
            'unable to acquire', 'could not acquire', 'no reader', 'cannot read',
            'unsupported format', 'reader for',
        )):
            return ('GeoServer could not open the raster reader. Check its GeoTIFF/GDAL support, '
                    'file permissions, and the GeoServer logs.')
        return ('GeoServer rejected the external GeoTIFF reference. Confirm the raster path '
                'is accessible from GeoServer and check the GeoServer log for the specific reason.')
    if status in (401, 403):
        return 'Check GeoServer REST credentials and workspace permissions.'
    if status == 409:
        return 'A GeoServer resource may already exist with this name; inspect the workspace catalog.'
    return 'Check GeoServer logs and permissions.'


def store_id():
    return 'lab_' + uuid4().hex


def canonical_zip(data, stem):
    # Forward only required file parts. Never forward arbitrary archive members.
    parts = get_archive_files(data)
    target = io.BytesIO()
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for suffix in ('.shp', '.shx', '.dbf', '.prj', '.cpg'):
            if suffix in parts:
                archive.writestr(stem + suffix, parts[suffix])
        if '.cpg' not in parts:
            archive.writestr(stem + '.cpg', b'UTF-8')
    return target.getvalue()


def _external_raster_reference(prepared, storage_root, mapped_root=''):
    """Build the GeoServer-visible *filesystem path*, not a file:// URI.

    GeoServer 3.0.2 on Windows successfully accepts an absolute path like
    E:\\GISAutomation\\raster_data\\published_rasters\\file.tif via external.geotiff,
    while file:///E:/... produced HTTP 400 (Failed to locate input file).
    The mapping is explicit for installations where GeoServer and Django have
    different filesystem roots; only paths below RASTER_STORAGE_ROOT qualify.
    """
    try:
        relative = prepared.relative_to(storage_root)
    except ValueError as exc:
        raise PublishError('Raster is outside the configured archive root.') from exc
    if not mapped_root:
        return str(prepared)
    if re.fullmatch(r'[A-Za-z]:[\\/].*', mapped_root):
        return str(PureWindowsPath(mapped_root).joinpath(*relative.parts))
    if mapped_root.startswith('/'):
        return str(PurePosixPath(mapped_root).joinpath(*relative.parts))
    raise PublishError('GEOSERVER_RASTER_SHARED_ROOT must be an absolute path.')


def _stream_fallback_enabled():
    """Never transfer multi-GiB rasters again unless an operator opts in."""
    return os.environ.get('GEOSERVER_RASTER_TRANSFER_FALLBACK', '').strip().lower() in {
        '1', 'true', 'yes', 'on'
    }


class GeoServer:
    def __init__(self):
        self.base = os.environ.get('GEOSERVER_URL', 'http://127.0.0.1:8080/geoserver').rstrip('/')
        self.workspace = os.environ.get('GEOSERVER_WORKSPACE', 'gis_lab')
        if not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,39}', self.workspace):
            raise PublishError('Invalid GeoServer workspace setting.')
        password = os.environ.get('GEOSERVER_PASSWORD')
        if not password:
            raise PublishError('Set GEOSERVER_PASSWORD in backend/.env and restart Django.')
        self.session = requests.Session()
        self.session.auth = (os.environ.get('GEOSERVER_USER', 'admin'), password)
        self.ws = f'/rest/workspaces/{self.workspace}'

    def request(self, method, path, allowed=(200, 201, 202, 204), **kwargs):
        try:
            response = self.session.request(method, self.base + path, timeout=kwargs.pop('timeout', (8, 120)), allow_redirects=False, **kwargs)
        except requests.RequestException as exc:
            raise PublishError('GeoServer connection failed or timed out. Check URL, service and network.') from exc
        if response.status_code not in allowed:
            # GeoServer sometimes returns HTML containing full local paths and settings.
            # Classify its response instead of passing unsafe raw body to the browser.
            hint = _geoserver_failure_hint(method, path, response.status_code, response.text)
            logger.warning('GeoServer REST failure: method=%s endpoint=%s status=%s classification=%s',
                           method, path.rsplit('/', 1)[-1].split('?')[0], response.status_code, hint)
            exc = PublishError(f'GeoServer {method} failed (HTTP {response.status_code}). {hint}')
            # HTTP 400 on an external GeoTIFF can mean either inaccessible path
            # or malformed imagery. Retry only for path errors, not reader errors.
            body = response.text.lower()[:12000]
            path_errors = ('failed to locate the input file', 'file not found',
                           'no such file', 'does not exist', 'cannot find',
                           'could not find', 'access denied', 'permission denied',
                           'not permitted', 'not found')
            exc.external_path_failure = (method == 'PUT' and response.status_code == 400
                                         and '/external.geotiff' in path
                                         and (any(token in body for token in path_errors)
                                              or not any(token in body for token in (
                                                  'unable to acquire', 'could not acquire',
                                                  'no reader', 'unsupported format',
                                                  'reader for', 'cannot read'))))
            raise exc
        return response

    def json(self, response):
        try:
            data = response.json()
        except ValueError as exc:
            raise PublishError('GeoServer returned an unexpected non-JSON response.') from exc
        if not isinstance(data, dict):
            raise PublishError('Unexpected GeoServer JSON response.')
        return data

    def workspace_ready(self):
        response = self.request('GET', self.ws + '.json', allowed=(200, 404))
        if response.status_code == 404:
            self.request('POST', '/rest/workspaces', json={'workspace': {'name': self.workspace}})

    def health(self):
        self.request('GET', '/rest/workspaces.json', timeout=(4, 8))
        return self.workspace

    
    
    def publish(self, kind, data, name=None, layer_name=None, title=None, external_raster=False):
        self.workspace_ready()

        # Unique datastore name; keep it for safe resource management.
        name = name or store_id()

        layer_name = layer_name or name
        title = title or layer_name

        if not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,59}', layer_name):
            raise PublishError('Invalid GeoServer layer name.')

        if kind not in ('wfs', 'wms'):
            raise PublishError('Unsupported publication type.')
        if not re.fullmatch(r'lab_[a-f0-9]{32}', name):
            raise PublishError('Invalid managed GeoServer store name.')

        collection = 'datastores' if kind == 'wfs' else 'coveragestores'
        path = f'{self.ws}/{collection}/{name}'

        publication = {
            'kind': kind,
            'workspace': self.workspace,
            'store': name,
            'name': '',
            'collection': collection,
            'external_raster': bool(kind == 'wms' and external_raster),
        }

        try:
            if kind == 'wfs':
                self.request(
                    'PUT',
                    path + '/file.shp',
                    params={'configure': 'first'},
                    data=canonical_zip(data, layer_name),
                    headers={'Content-Type': 'application/zip'},
                )

                response = self.json(
                    self.request('GET', path + '/featuretypes.json')
                )
                entries = (response.get('featureTypes') or {}).get('featureType', [])

            elif kind == 'wms':
                if external_raster:
                    # GeoServer's external.geotiff endpoint expects the file
                    # path as seen by the GeoServer process. On Windows, do
                    # NOT use Path.as_uri() / PureWindowsPath.as_uri():
                    # GeoServer 3.0.2 returns 400 for file:///E:/... but 201
                    # for E:\\... (confirmed against the local Windows service).
                    prepared = Path(data).resolve(strict=True)
                    from .raster_storage import archive_root
                    gs_path = _external_raster_reference(
                        prepared, archive_root(),
                        os.environ.get('GEOSERVER_RASTER_SHARED_ROOT', '').strip(),
                    )
                    publication['transfer_method'] = 'external'
                    try:
                        self.request(
                            'PUT', path + '/external.geotiff',
                            params={'configure': 'first', 'coverageName': layer_name},
                            data=gs_path.encode('utf-8'),
                            headers={'Content-Type': 'text/plain'},
                            timeout=(8, 180),
                        )
                    except PublishError as exc:
                        # Default: stop and report the failure. A streamed
                        # GeoTIFF transfer can be many GiB, so it is an
                        # explicitly enabled fallback, NOT an automatic retry.
                        if not (_stream_fallback_enabled() and
                                getattr(exc, 'external_path_failure', False)):
                            raise
                        if not self.discard(publication):
                            raise PublishError(
                                'GeoServer external publication failed and its partial store '
                                'could not be removed safely; direct transfer was not started.'
                            ) from exc
                        with prepared.open('rb') as stream:
                            self.request(
                                'PUT', path + '/file.geotiff',
                                params={'configure': 'first', 'coverageName': layer_name},
                                data=stream,
                                headers={'Content-Type': 'image/tiff'},
                                timeout=(15, 7200),
                            )
                        publication['transfer_method'] = 'geoserver_stream'

                else:
                    # Backward-compatible path for smaller legacy uploads.
                    with open(data, 'rb') as stream:
                        self.request(
                            'PUT', path + '/file.geotiff',
                            params={'configure': 'first', 'coverageName': layer_name},
                            data=stream, headers={'Content-Type': 'image/tiff'},
                            timeout=(8, 1800),
                        )

                response = self.json(
                    self.request('GET', path + '/coverages.json')
                )
                entries = (response.get('coverages') or {}).get('coverage', [])

            else:
                raise PublishError('Unsupported publication type.')

            if isinstance(entries, dict):
                entries = [entries]

            # A shapefile data store may expose the ZIP's feature-type name or
            # the store name, depending on GeoServer version/configuration.
            # Store the actual single returned resource rather than assuming it
            # matches the requested display name. Never attach to an unrelated
            # resource if GeoServer returns several candidates.
            if not isinstance(entries, list) or len(entries) != 1:
                raise PublishError('GeoServer did not publish exactly one resource.')
            actual_name = entries[0].get('name') if isinstance(entries[0], dict) else None
            if not isinstance(actual_name, str) or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,127}', actual_name):
                raise PublishError('GeoServer returned an invalid resource name.')

            # Update the actual published resource's display title.
            encoded_name = quote(actual_name, safe='')
            resource_path = (
                f'{path}/featuretypes/{encoded_name}.json'
                if kind == 'wfs'
                else f'{path}/coverages/{encoded_name}.json'
            )

            resource_key = 'featureType' if kind == 'wfs' else 'coverage'

            self.request(
                'PUT',
                resource_path,
                json={
                    resource_key: {
                        'title': title,
                    }
                },
            )

            publication['name'] = actual_name
            return publication

        except Exception:
            self.discard(publication)
            raise



    def discard(self, publication):
        # A failed cleanup should not hide the actual import failure. Never purge other stores.
        try:
            if publication['workspace'] != self.workspace or not re.fullmatch(r'lab_[a-f0-9]{32}', publication['store']):
                return False
            params = {'recurse': 'true'}
            if publication['collection'] == 'coveragestores':
                params['purge'] = 'none'  # Never delete files in the project's external archive.
            self.request('DELETE', f'{self.ws}/{publication["collection"]}/{publication["store"]}', params=params, allowed=(200, 202, 204, 404))
            return True
        except (PublishError, KeyError):
            return False

    @staticmethod
    def qualified(publication):
        return publication['workspace'] + ':' + publication['name']

    def features(self, publication, bbox=None, count=100, start=0, cql_filter=None, property_name=None):
        params = {'service': 'WFS', 'version': '2.0.0', 'request': 'GetFeature',
                  'typeNames': self.qualified(publication), 'outputFormat': 'application/json',
                  'srsName': 'EPSG:4326', 'count': count, 'startIndex': start}
        if cql_filter:
            params['CQL_FILTER'] = cql_filter
        if property_name:
            params['propertyName'] = property_name
        # Force longitude-first OGC CRS84 in BBOX (WFS 2 axis order differs for EPSG URNs).
        if bbox is not None:
            params['bbox'] = ','.join(map(str, bbox)) + ',urn:ogc:def:crs:OGC:1.3:CRS84'
        data = self.json(self.request('GET', '/' + quote(publication['workspace'], safe='') + '/wfs', params=params))
        if data.get('type') != 'FeatureCollection' or not isinstance(data.get('features'), list):
            raise PublishError('GeoServer did not return a WFS GeoJSON FeatureCollection.')
        return data

    def update_features(self, publication, match_field, match_value, update_field, update_value):
        namespaces = self.json(self.request(
            'GET', f'/rest/namespaces/{quote(publication["workspace"], safe="")}.json'
        ))
        namespace_uri = (namespaces.get('namespace') or {}).get('uri')
        if not namespace_uri:
            raise PublishError('GeoServer workspace namespace could not be resolved.')

        wfs_ns = 'http://www.opengis.net/wfs'
        ogc_ns = 'http://www.opengis.net/ogc'
        ET.register_namespace('wfs', wfs_ns)
        ET.register_namespace('ogc', ogc_ns)
        root = ET.Element(f'{{{wfs_ns}}}Transaction', {
            'service': 'WFS',
            'version': '1.1.0',
            f'xmlns:{publication["workspace"]}': namespace_uri,
        })
        update = ET.SubElement(root, f'{{{wfs_ns}}}Update', {
            'typeName': f'{publication["workspace"]}:{publication["name"]}',
        })
        prop = ET.SubElement(update, f'{{{wfs_ns}}}Property')
        ET.SubElement(prop, f'{{{wfs_ns}}}Name').text = update_field
        ET.SubElement(prop, f'{{{wfs_ns}}}Value').text = str(update_value)
        filter_node = ET.SubElement(update, f'{{{ogc_ns}}}Filter')
        predicate = ET.SubElement(filter_node, f'{{{ogc_ns}}}PropertyIsEqualTo', {'matchCase': 'true'})
        ET.SubElement(predicate, f'{{{ogc_ns}}}PropertyName').text = match_field
        ET.SubElement(predicate, f'{{{ogc_ns}}}Literal').text = str(match_value)

        response = self.request(
            'POST',
            '/' + quote(publication['workspace'], safe='') + '/wfs',
            params={'service': 'WFS', 'version': '1.1.0', 'request': 'Transaction'},
            data=ET.tostring(root, encoding='utf-8', xml_declaration=True),
            headers={'Content-Type': 'text/xml'},
        )
        try:
            result = ET.fromstring(response.content)
            summary = result.find(f'.//{{{wfs_ns}}}TransactionSummary')
            updated = summary.findtext(f'{{{wfs_ns}}}totalUpdated') if summary is not None else None
            return int(updated)
        except (ET.ParseError, TypeError, ValueError) as exc:
            raise PublishError('GeoServer returned an invalid WFS transaction response.') from exc

    def image(self, publication, bbox, crs='EPSG:3857', size=256, image_format='image/png'):
        response = self.request('GET', '/' + quote(publication['workspace'], safe='') + '/wms', params={
            'service': 'WMS', 'version': '1.1.1', 'request': 'GetMap', 'layers': self.qualified(publication),
            'styles': '', 'srs': crs, 'bbox': ','.join(map(str, bbox)), 'width': size, 'height': size,
            'format': image_format, 'transparent': 'true'})
        if not response.headers.get('Content-Type', '').lower().startswith(image_format):
            raise PublishError('GeoServer WMS returned an error instead of an image.')
        return response.content
