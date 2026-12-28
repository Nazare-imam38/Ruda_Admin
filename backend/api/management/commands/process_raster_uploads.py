"""Compatibility command: jobs now start automatically after upload/approval."""
from django.core.management.base import BaseCommand

class Command(BaseCommand):
    help = 'Legacy command (no longer needed). Raster jobs start automatically.'

    def add_arguments(self, parser):
        parser.add_argument('--once', action='store_true')
        parser.add_argument('--poll-seconds', type=float, default=3)

    def handle(self, *args, **options):
        self.stdout.write('No manual raster queue is needed. Uploads automatically inspect with GDAL, and approval starts publication.')
