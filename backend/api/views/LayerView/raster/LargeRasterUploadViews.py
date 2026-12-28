"""Local-only lab endpoints for resumable raster upload chunks.

Never deploy with AllowAny to a publicly reachable server. Use auth/CSRF,
rate limits, disk quotas and a reverse proxy before production exposure.
"""
import os
from uuid import UUID
from django.conf import settings
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from api import large_raster_jobs as jobs
from api.importer import ImportValidationError
from api.views.common import error


def permitted(request):
    return (settings.DEBUG and
            os.environ.get('RASTER_LARGE_UPLOADS_ENABLED', '0') == '1' and
            request.META.get('REMOTE_ADDR') in ('127.0.0.1', '::1'))


def safe_error(exc):
    return error(str(exc), 409 if 'offset mismatch' in str(exc).lower() else 400)


class LargeRasterSessionView(APIView):
    parser_classes = [JSONParser]

    def post(self, request):
        if not permitted(request):
            return error('Large raster upload is disabled or not authorized for this host.', 403)
        try:
            return Response(jobs.create_session(request.data), status=201)
        except (ImportValidationError, OSError, ValueError) as exc:
            return safe_error(exc)


class LargeRasterSessionDetailView(APIView):
    def get(self, request, upload_id):
        if not permitted(request):
            return error('Large raster upload is disabled or not authorized for this host.', 403)
        try:
            return Response(jobs.checked_status(upload_id))
        except ImportValidationError as exc:
            return safe_error(exc)

    def delete(self, request, upload_id):
        if not permitted(request):
            return error('Large raster upload is disabled or not authorized for this host.', 403)
        try:
            jobs.cancel(upload_id)
            return Response(status=204)
        except ImportValidationError as exc:
            return safe_error(exc)


class LargeRasterChunkView(APIView):
    # DRF must not parse a binary body into memory; read the raw WSGI stream.
    parser_classes = []

    def put(self, request, upload_id):
        if not permitted(request):
            return error('Large raster upload is disabled or not authorized for this host.', 403)
        try:
            if request.content_type != 'application/octet-stream':
                raise ImportValidationError('Chunk Content-Type must be application/octet-stream.')
            offset = int(request.META.get('HTTP_UPLOAD_OFFSET', '-1'))
            length = int(request.META.get('CONTENT_LENGTH', '-1'))
            if offset < 0:
                raise ImportValidationError('Missing or invalid Upload-Offset header.')
            if length <= 0 or length > jobs.CHUNK_BYTES:
                raise ImportValidationError(f'Chunk must be between 1 and {jobs.CHUNK_BYTES} bytes.')
            # Stream in bounded 1 MB pieces. No request.body or MultipartParser.
            data = jobs.append_chunk(upload_id, offset, request._request, length,
                                     request.META.get('HTTP_X_CHUNK_SHA256', ''))
            return Response(data)
        except (ImportValidationError, ValueError, OSError) as exc:
            return safe_error(exc)


class LargeRasterFinishView(APIView):
    def post(self, request, upload_id):
        if not permitted(request):
            return error('Large raster upload is disabled or not authorized for this host.', 403)
        try:
            return Response(jobs.finish(upload_id), status=202)
        except (ImportValidationError, OSError) as exc:
            return safe_error(exc)


class RasterReinspectView(APIView):
    def post(self, request, upload_id):
        if not permitted(request):
            return error('Raster inspection is disabled or not authorized.', 403)
        try:
            return Response(jobs.reinspect(upload_id), status=202)
        except (ImportValidationError, OSError) as exc:
            return safe_error(exc)


class RasterApproveView(APIView):
    parser_classes = [JSONParser]

    def post(self, request, upload_id):
        if not permitted(request):
            return error('Raster publication is disabled or not authorized.', 403)
        try:
            payload = request.data or {}
            if not isinstance(payload, dict):
                raise ImportValidationError('Approval must be a JSON object.')
            return Response(jobs.approve(upload_id, payload.get('optimize', False)), status=202)
        except (ImportValidationError, OSError) as exc:
            return safe_error(exc)
