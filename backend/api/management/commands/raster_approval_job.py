"""One-shot automatic raster task, started by upload/approval endpoints."""
from django.core.management.base import BaseCommand
from api.raster_approval import inspect, publish

class Command(BaseCommand):
    help = 'Internal automatic GDAL inspection or GeoServer publication; no manual queue.'

    def add_arguments(self, parser):
        parser.add_argument('--upload-id', required=True)
        parser.add_argument('--phase', choices=['inspect','publish'], required=True)

    def handle(self, *args, **options):
        upload_id = options['upload_id']
        if options['phase'] == 'inspect':
            inspect(upload_id)
        else:
            publish(upload_id)
