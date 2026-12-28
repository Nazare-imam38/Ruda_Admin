"""Legacy import alias; implementation lives in api.vector.physical_tables."""
import importlib as _importlib
import sys as _sys
_sys.modules[__name__] = _importlib.import_module("api.vector.physical_tables")
