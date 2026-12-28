"""Legacy import alias; implementation lives in api.raster.approval."""
import importlib as _importlib
import sys as _sys
_sys.modules[__name__] = _importlib.import_module("api.raster.approval")
