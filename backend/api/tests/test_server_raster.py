"""Safety and GeoServer-metadata checks for the direct raster registration feature."""
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase

from api.importer import ImportValidationError
from api.raster_storage import raster_details
from api.server_raster import discover_files, server_file, _existing_coverage


class ServerRasterPathTests(SimpleTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        env = patch.dict(os.environ, {'RASTER_STORAGE_ROOT': self.tmp.name})
        env.start()
        self.addCleanup(env.stop)
        self.details = raster_details(45, 'Chahar Bagh', 'dsm')
        self.category = Path(self.tmp.name) / 'projects/chahar-bagh/project-45/dsm'
        self.category.mkdir(parents=True)
        self.good = self.category / 'elevation.tif'
        self.good.write_bytes(b'II\x2a\x00')  # Dummy nonempty file; no GDAL call in path checks.

    def test_project_geotiff_is_discovered(self):
        results = discover_files(self.details)
        self.assertEqual(len(results), 1)
        self.assertEqual(server_file(self.details, results[0]['relative_path']), self.good)

    def test_wrong_project_and_traversal_are_rejected(self):
        for path in ('../../Windows/system32/sensitive.tif',
                     '/etc/passwd',
                     'projects/other/project-48/dsm/elevation.tif',
                     'E:\\private\\raster.tif'):
            with self.subTest(path=path):
                with self.assertRaises(ImportValidationError):
                    server_file(self.details, path)

    def test_non_geotiff_is_rejected(self):
        other = self.category / 'photo.ecw'
        other.write_bytes(b'fake')
        with self.assertRaises(ImportValidationError):
            server_file(self.details, 'projects/chahar-bagh/project-45/dsm/photo.ecw')


class GeoServerCoverageTests(SimpleTestCase):
    def test_registered_coverage_must_match_workspace_and_have_bounds(self):
        class FakeGeoServer:
            workspace = 'gis_lab'

            def request(self, method, path):
                if path.startswith('/rest/layers/'):
                    return {'layer': {'resource': {'href':
                        'http://localhost:8080/geoserver/rest/workspaces/gis_lab/coveragestores/dsm_store/coverages/DSM_45.json'}}}
                if '/coveragestores/' in path:
                    return {'coverage': {'srs': 'EPSG:32643', 'latLonBoundingBox': {
                        'minx': 74.2, 'miny': 31.4, 'maxx': 74.5, 'maxy': 31.7}}}
                raise AssertionError('Unexpected URL: ' + path)

            def json(self, response):
                return response

        publication, meta = _existing_coverage(FakeGeoServer(), 'DSM_45')
        self.assertEqual(publication['kind'], 'wms')
        self.assertFalse(publication['managed'])
        self.assertEqual(meta['bbox'], [74.2, 31.4, 74.5, 31.7])
        with self.assertRaises(ImportValidationError):
            _existing_coverage(FakeGeoServer(), '../../admin')
