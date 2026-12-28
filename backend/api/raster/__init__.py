"""Raster tools (GDAL, storage, upload jobs, approval)."""
from .core import *  # Existing api.raster API

# Keep private utility imports used by older integrations available too.
from . import core as _core

def __getattr__(name):
    return getattr(_core, name)
