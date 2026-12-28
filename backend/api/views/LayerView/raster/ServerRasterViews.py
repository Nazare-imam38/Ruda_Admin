"""Local-development administration for registering existing GeoServer rasters.

Production deployment must replace this guard with authenticated staff-only
permissions, audit logging and a separately controlled file catalog.
"""
from django.conf import settings
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from api.geoserver import PublishError
from api.importer import ImportValidationError
from api.models import Layer
from api.raster_storage import raster_details
from api.serializers import LayerSerializer
from api.server_raster import discover_files, publish_server_geotiff, register_existing_coverage
from api.views.common import error


def permitted(request):
    # No unrestricted filesystem access, no unauthenticated public publishing.
    return (settings.DEBUG and
            request.META.get('REMOTE_ADDR') in ('127.0.0.1', '::1') and
            __import__('os').environ.get('RASTER_SERVER_PUBLISH_ENABLED', '0') == '1')


class ServerRasterFilesView(APIView):
    def get(self, request):
        if not permitted(request):
            return error('Server raster registration is disabled for this host. See RASTER_SERVER_PUBLISH_ENABLED.', 403)
        try:
            details = raster_details(request.query_params.get('project_id'),
                                     request.query_params.get('project_name'),
                                     request.query_params.get('raster_type'),
                                     request.query_params.get('capture_date', ''))
            return Response({'project_id': details['project_id'], 'files': discover_files(details)})
        except (ImportValidationError, OSError, ValueError) as exc:
            return error(exc)


class ServerRasterPublishView(APIView):
    parser_classes = [JSONParser]

    def post(self, request):
        if not permitted(request):
            return error('Server raster registration is disabled for this host. See RASTER_SERVER_PUBLISH_ENABLED.', 403)
        try:
            layer = publish_server_geotiff(request.data)
            return Response(LayerSerializer(layer).data, status=201)
        except PublishError as exc:
            return error(exc, 502)
        except (ImportValidationError, OSError, ValueError, TypeError) as exc:
            return error(exc)


class ExistingCoverageRegisterView(APIView):
    parser_classes = [JSONParser]

    def post(self, request):
        if not permitted(request):
            return error('Server raster registration is disabled for this host. See RASTER_SERVER_PUBLISH_ENABLED.', 403)
        try:
            layer = register_existing_coverage(request.data)
            return Response(LayerSerializer(layer).data, status=201)
        except PublishError as exc:
            return error(exc, 502)
        except (ImportValidationError, OSError, ValueError, TypeError) as exc:
            return error(exc)
