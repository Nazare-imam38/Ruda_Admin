"""Mock GeoServer REST publishing; does not require a running GeoServer."""
from unittest.mock import Mock, patch
from pathlib import Path
from tempfile import TemporaryDirectory
from django.test import SimpleTestCase
from api.geoserver import GeoServer, PublishError, _external_raster_reference


class GeoServerPublicationTests(SimpleTestCase):
    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only'})
    def test_shapefile_uses_actual_single_feature_type_name(self):
        server = GeoServer()
        server.workspace_ready = Mock()
        server.discard = Mock()
        server.request = Mock(return_value=Mock())
        server.json = Mock(return_value={'featureTypes': {'featureType': [{'name': 'lab_actual'}]}})
        with patch('api.geoserver.canonical_zip', return_value=b'zip'):
            result = server.publish('wfs', b'input', layer_name='requested_name', title='Readable title')
        self.assertEqual(result['name'], 'lab_actual')
        self.assertTrue(any('/featuretypes/lab_actual.json' in call.args[1] for call in server.request.call_args_list))
        server.discard.assert_not_called()

    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only'})
    def test_multiple_feature_types_trigger_cleanup(self):
        server = GeoServer()
        server.workspace_ready = Mock()
        server.discard = Mock()
        server.request = Mock(return_value=Mock())
        server.json = Mock(return_value={'featureTypes': {'featureType': [{'name': 'a'}, {'name': 'b'}]}})
        with patch('api.geoserver.canonical_zip', return_value=b'zip'):
            with self.assertRaisesRegex(PublishError, 'exactly one'):
                server.publish('wfs', b'input', layer_name='requested_name')
        server.discard.assert_called_once()

    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only'})
    def test_invalid_store_name_rejected_without_creating_resource(self):
        server = GeoServer()
        server.workspace_ready = Mock()
        server.request = Mock()
        with self.assertRaisesRegex(PublishError, 'store name'):
            server.publish('wfs', b'input', name='existing_store', layer_name='requested_name')
        server.request.assert_not_called()


class GeoServerRasterErrorTests(SimpleTestCase):
    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only'})
    def test_missing_external_file_reports_shared_directory_and_hides_path(self):
        server = GeoServer()
        response = Mock(status_code=400, text='Failed to locate the input file file:///private/secret/ortho.tif')
        with patch.object(server.session, 'request', return_value=response):
            with self.assertRaises(PublishError) as caught:
                server.request('PUT', server.ws + '/coveragestores/lab_0123456789abcdef0123456789abcdef/external.geotiff')
        self.assertIn('GEOSERVER_RASTER_SHARED_ROOT', str(caught.exception))
        self.assertNotIn('/private/secret', str(caught.exception))

    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only'})
    def test_generic_external_bad_request_has_access_guidance(self):
        server = GeoServer()
        response = Mock(status_code=400, text='<html>Bad Request</html>')
        with patch.object(server.session, 'request', return_value=response):
            with self.assertRaisesRegex(PublishError, 'external GeoTIFF reference'):
                server.request('PUT', server.ws + '/coveragestores/lab_0123456789abcdef0123456789abcdef/external.geotiff')

    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only'})
    def test_reader_error_classified(self):
        server = GeoServer()
        response = Mock(status_code=400, text='Unable to acquire a reader for this coverage with format GeoTIFF')
        with patch.object(server.session, 'request', return_value=response):
            with self.assertRaisesRegex(PublishError, 'raster reader'):
                server.request('PUT', server.ws + '/coveragestores/lab_0123456789abcdef0123456789abcdef/external.geotiff')


class ExternalRasterFallbackTests(SimpleTestCase):
    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only',
                               'GEOSERVER_RASTER_SHARED_ROOT': '',
                               'GEOSERVER_RASTER_TRANSFER_FALLBACK': 'true'})
    def test_explicit_opt_in_allows_stream_fallback(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as folder:
            raster = Path(folder) / 'published.tif'
            raster.write_bytes(b'example-raster-content')
            server = GeoServer()
            server.workspace_ready = Mock()
            server.discard = Mock(return_value=True)
            calls = []

            def fake_request(method, path, **kwargs):
                calls.append((method, path, kwargs))
                if path.endswith('/external.geotiff'):
                    error = PublishError('Cannot access GeoServer-side path')
                    error.external_path_failure = True
                    raise error
                if path.endswith('/file.geotiff'):
                    self.assertEqual(kwargs['data'].read(), b'example-raster-content')
                return Mock()

            server.request = Mock(side_effect=fake_request)
            server.json = Mock(return_value={'coverages': {'coverage': [{'name': 'green_berg'}]}})
            with patch('api.raster_storage.archive_root', return_value=Path(folder)):
                published = server.publish('wms', raster, layer_name='green_berg',
                                           external_raster=True)
            self.assertEqual(published['transfer_method'], 'geoserver_stream')
            self.assertEqual(published['name'], 'green_berg')
            self.assertTrue(any(path.endswith('/file.geotiff') for _, path, _ in calls))
            self.assertTrue(raster.exists())

    @patch.dict('os.environ', {'GEOSERVER_PASSWORD': 'test-only'})
    def test_reader_error_does_not_initiate_large_retry(self):
        server = GeoServer()
        response = Mock(status_code=400, text='Unable to acquire a reader for GeoTIFF')
        with patch.object(server.session, 'request', return_value=response):
            with self.assertRaises(PublishError) as captured:
                server.request('PUT', server.ws + '/coveragestores/lab_0123456789abcdef0123456789abcdef/external.geotiff')
        self.assertFalse(captured.exception.external_path_failure)


class ExternalRasterNativePathTests(SimpleTestCase):
    def test_windows_mapping_is_native_path_not_uri(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            raster = root / 'published_rasters' / 'green_berg_ortho.tif'
            raster.parent.mkdir()
            raster.write_bytes(b'tiff')
            result = _external_raster_reference(raster, root, r'E:\GISAutomation\raster_data')
            self.assertEqual(result, r'E:\GISAutomation\raster_data\published_rasters\green_berg_ortho.tif')
            self.assertNotIn('file://', result)

    def test_external_publication_sends_native_path_after_inspection(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            raster = root / 'published_rasters' / 'green_berg_ortho.tif'
            raster.parent.mkdir()
            raster.write_bytes(b'example-raster')
            with patch.dict('os.environ', {
                'GEOSERVER_PASSWORD': 'test-only',
                'GEOSERVER_RASTER_SHARED_ROOT': r'E:\GISAutomation\raster_data',
                'GEOSERVER_RASTER_TRANSFER_FALLBACK': '0',
            }):
                server = GeoServer()
                server.workspace_ready = Mock()
                server.request = Mock(return_value=Mock())
                server.json = Mock(return_value={
                    'coverages': {'coverage': [{'name': 'green_berg_ortho'}]}
                })
                with patch('api.raster_storage.archive_root', return_value=root):
                    result = server.publish('wms', raster, layer_name='green_berg_ortho',
                                            external_raster=True)
                external = [c for c in server.request.call_args_list
                            if c.args[1].endswith('/external.geotiff')]
                self.assertEqual(len(external), 1)
                self.assertEqual(
                    external[0].kwargs['data'].decode('utf-8'),
                    r'E:\GISAutomation\raster_data\published_rasters\green_berg_ortho.tif'
                )
                self.assertEqual(result['transfer_method'], 'external')
                self.assertFalse(any(c.args[1].endswith('/file.geotiff')
                                     for c in server.request.call_args_list))

    def test_path_failure_does_not_stream_by_default(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            raster = root / 'published.tif'
            raster.write_bytes(b'example')
            with patch.dict('os.environ', {
                'GEOSERVER_PASSWORD': 'test-only',
                'GEOSERVER_RASTER_TRANSFER_FALLBACK': '0',
                'GEOSERVER_RASTER_SHARED_ROOT': '',
            }):
                server = GeoServer()
                server.workspace_ready = Mock()
                server.discard = Mock(return_value=True)
                def fake_request(method, path, **kwargs):
                    if path.endswith('/external.geotiff'):
                        error = PublishError('Raster path unavailable')
                        error.external_path_failure = True
                        raise error
                    if path.endswith('/file.geotiff'):
                        self.fail('An 8 GiB retransfer must not happen implicitly')
                    return Mock()
                server.request = Mock(side_effect=fake_request)
                with patch('api.raster_storage.archive_root', return_value=root):
                    with self.assertRaises(PublishError):
                        server.publish('wms', raster, external_raster=True)
                self.assertFalse(any(c.args[1].endswith('/file.geotiff')
                                     for c in server.request.call_args_list))
