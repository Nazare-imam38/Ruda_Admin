import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { api } from '../../api';
import MapPanel from '../../components/MapPanel';
import LandFilters from './components/LandFilters';
import LandSubHeader from './components/LandSubHeader';
import LayerManager from './components/LayerManager';
import LeftToolbar from './components/LeftToolbar';
import BoundaryAttributeTable from './components/AdministrativeBoundaries/BoundaryAttributeTable';

const LAND_MAP_CENTER = [69.3, 31.2];
const boundaryDataCache = new Map();

function findNamedFeature(geojson, name, kind) {
  const expectedName = name.trim().toLowerCase();
  return geojson?.features?.find(feature => {
    const properties = feature.properties || {};
    const entries = Object.entries(properties);
    const nameFields = entries.filter(([key]) =>
      new RegExp(`name|${kind}`, 'i').test(key)
    );

    const matchesName = ([, value]) =>
      String(value ?? '').trim().toLowerCase() === expectedName;
    return nameFields.some(matchesName);
  });
}

function calculateBounds(feature) {
  const coordinates = [];

  function collect(value) {
    if (
      Array.isArray(value) &&
      value.length >= 2 &&
      typeof value[0] === 'number' &&
      typeof value[1] === 'number'
    ) {
      coordinates.push(value);
      return;
    }

    if (Array.isArray(value)) value.forEach(collect);
  }

  collect(feature?.geometry?.coordinates);

  if (!coordinates.length) return null;

  const longitudes = coordinates.map(point => point[0]);
  const latitudes = coordinates.map(point => point[1]);

  return [
    Math.min(...longitudes),
    Math.min(...latitudes),
    Math.max(...longitudes),
    Math.max(...latitudes),
  ];
}

function parseLayerBounds(bbox) {
  const values = Array.isArray(bbox)
    ? bbox
    : typeof bbox === 'string'
      ? bbox.split(',').map(Number)
      : [];

  return values.length === 4 && values.every(Number.isFinite)
    ? values
    : [60, 23, 78, 38];
}

function loadBoundaryData(layer) {
  const bbox = parseLayerBounds(layer.bbox).join(',');
  const cacheKey = `${layer.id}:${layer.version ?? ''}:${layer.updated_at ?? ''}:${bbox}`;
  const cached = boundaryDataCache.get(cacheKey);
  if (cached) return cached;

  const request = api.geojson(layer.id, bbox);
  boundaryDataCache.set(cacheKey, request);
  request.catch(() => {
    if (boundaryDataCache.get(cacheKey) === request) {
      boundaryDataCache.delete(cacheKey);
    }
  });
  return request;
}

export default function LandInformation() {
  const [layers, setLayers] = useState([]);
  const [selectedDistricts, setSelectedDistricts] = useState([]);
  const [selectedTehsils, setSelectedTehsils] = useState([]);
  const [selectedMauzas, setSelectedMauzas] = useState([]);
  const [boundaryReady, setBoundaryReady] = useState({
    district: false,
    tehsil: false,
  });
  const [zoomTarget, setZoomTarget] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTool, setActiveTool] = useState('layers');
  const [layerManagerOpen, setLayerManagerOpen] = useState(true);
  const [verificationStatus, setVerificationStatus] = useState('verified');
  const [attributeLayerId, setAttributeLayerId] = useState(null);
  const originalDistrictLayer = useRef(null);
  const originalTehsilLayer = useRef(null);
  const originalMauzaLayer = useRef(null);
  const districtZoomTarget = useRef(null);

  useEffect(() => {
    let active = true;

    function prepareBoundary(layer, kind) {
      if (!layer) {
        setBoundaryReady(current => ({ ...current, [kind]: true }));
        return;
      }

      loadBoundaryData(layer)
        .then(() => {
          if (active) {
            setBoundaryReady(current => ({ ...current, [kind]: true }));
          }
        })
        .catch(err => {
          if (active) {
            setBoundaryReady(current => ({ ...current, [kind]: true }));
            setError(`Could not prepare ${layer.name} boundary: ${err.message}`);
          }
        });
    }

    api.layers()
      .then(list => {
        if (!active) return;

        const districtLayer = list.find(item =>
          item.name.toLowerCase().includes('district')
        );
        const tehsilLayer = list.find(item =>
          item.name.toLowerCase().includes('tehsil')
        );
        const mauzaLayer = list.find(item =>
          item.name.toLowerCase().includes('mauza')
        );
        if (districtLayer) {
          originalDistrictLayer.current = {
            id: districtLayer.id,
            is_visible: districtLayer.is_visible,
            style: districtLayer.style,
            preview_geojson: districtLayer.preview_geojson,
          };
        }
        if (mauzaLayer) {
          originalMauzaLayer.current = {
            id: mauzaLayer.id,
            is_visible: mauzaLayer.is_visible,
            style: mauzaLayer.style,
            preview_geojson: mauzaLayer.preview_geojson,
          };
        }
        if (tehsilLayer) {
          originalTehsilLayer.current = {
            id: tehsilLayer.id,
            is_visible: tehsilLayer.is_visible,
            style: tehsilLayer.style,
            preview_geojson: tehsilLayer.preview_geojson,
          };
        }
        setLayers(list);
        prepareBoundary(districtLayer, 'district');
        prepareBoundary(tehsilLayer, 'tehsil');
      })
      .catch(err => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!layers.length) return undefined;

    const districtLayer = layers.find(item =>
      item.name.toLowerCase().includes('district')
    );

    if (!selectedDistricts.length) {
      districtZoomTarget.current = null;
      if (districtLayer && originalDistrictLayer.current) {
        const original = originalDistrictLayer.current;
        setLayers(current =>
          current.map(item =>
            item.id === original.id
              ? {
                  ...item,
                  is_visible: original.is_visible,
                  style: original.style,
                  preview_geojson: original.preview_geojson,
                }
              : item
          )
        );
      }
      setError('');
      setZoomTarget(null);
      return undefined;
    }

    if (!districtLayer) {
      setError('District GIS layer was not found.');
      return undefined;
    }

    let active = true;

    async function zoomToDistrict() {
      try {
        setError('');
        const geojson = await loadBoundaryData(districtLayer);

        if (!active) return;

        const features = selectedDistricts
          .map(name => ({
            name,
            feature: findNamedFeature(geojson, name, 'district'),
          }));
        const missing = features.filter(item => !item.feature).map(item => item.name);
        if (missing.length) {
          setError(`Could not find ${missing.join(', ')} in the District GIS boundary data.`);
          return;
        }

        const matchedFeatures = features.map(item => item.feature);
        const bounds = matchedFeatures.map(calculateBounds).filter(Boolean);
        if (!bounds.length) {
          setError('Could not calculate the selected district boundary.');
          return;
        }
        const bbox = [
          Math.min(...bounds.map(bound => bound[0])),
          Math.min(...bounds.map(bound => bound[1])),
          Math.max(...bounds.map(bound => bound[2])),
          Math.max(...bounds.map(bound => bound[3])),
        ];
        const original = originalDistrictLayer.current;

        setLayers(current =>
          current.map(item =>
            item.id === districtLayer.id
              ? {
                  ...item,
                  is_visible: true,
                  style: {
                    ...original?.style,
                    color: '#d99000',
                    fill_opacity: 0.06,
                    line_width: 2.5,
                    layer_opacity: 1,
                  },
                  preview_geojson: {
                    type: 'FeatureCollection',
                    features: matchedFeatures,
                  },
                }
              : item
          )
        );
        const target = {
          bbox,
          padding: 28,
          maxZoom: 15,
          duration: 200,
          token: Date.now(),
        };
        districtZoomTarget.current = target;
        setZoomTarget(target);
      } catch (err) {
        if (active) setError(err.message);
      }
    }

    zoomToDistrict();
    return () => {
      active = false;
    };
  }, [selectedDistricts, layers.length]);

  useEffect(() => {
    if (!layers.length) return undefined;

    const tehsilLayer = layers.find(item =>
      item.name.toLowerCase().includes('tehsil')
    );
    if (!selectedTehsils.length) {
      if (tehsilLayer && originalTehsilLayer.current) {
        const original = originalTehsilLayer.current;
        setLayers(current =>
          current.map(item =>
            item.id === original.id
              ? {
                  ...item,
                  is_visible: original.is_visible,
                  style: original.style,
                  preview_geojson: original.preview_geojson,
                }
              : item
          )
        );
      }
      setZoomTarget(selectedDistricts.length ? districtZoomTarget.current : null);
      return undefined;
    }

    if (!tehsilLayer) {
      setError('Tehsil GIS layer was not found.');
      return undefined;
    }

    let active = true;

    async function showSelectedTehsils() {
      try {
        setError('');
        const geojson = await loadBoundaryData(tehsilLayer);

        if (!active) return;

        const results = selectedTehsils.map(name => ({
          name,
          feature: findNamedFeature(geojson, name, 'tehsil'),
        }));
        const missing = results
          .filter(item => !item.feature)
          .map(item => item.name);
        if (missing.length) {
          setError(`Could not find ${missing.join(', ')} in the Tehsil GIS boundary data.`);
          return;
        }

        const matchedFeatures = results.map(item => item.feature);
        const featureBounds = matchedFeatures
          .map(calculateBounds)
          .filter(Boolean);
        if (!featureBounds.length) {
          setError('Could not calculate the selected tehsil boundary.');
          return;
        }

        const bbox = [
          Math.min(...featureBounds.map(bound => bound[0])),
          Math.min(...featureBounds.map(bound => bound[1])),
          Math.max(...featureBounds.map(bound => bound[2])),
          Math.max(...featureBounds.map(bound => bound[3])),
        ];
        const original = originalTehsilLayer.current;

        setLayers(current =>
          current.map(item =>
            item.id === tehsilLayer.id
              ? {
                  ...item,
                  is_visible: true,
                  style: {
                    ...original?.style,
                    color: '#087f68',
                    fill_opacity: 0.06,
                    line_width: 3,
                    layer_opacity: 1,
                  },
                  preview_geojson: {
                    type: 'FeatureCollection',
                    features: matchedFeatures,
                  },
                }
              : item
          )
        );
        setZoomTarget({
          bbox,
          padding: 28,
          maxZoom: 15,
          duration: 200,
          token: Date.now(),
        });
      } catch (err) {
        if (active) setError(err.message);
      }
    }

    showSelectedTehsils();
    return () => {
      active = false;
    };
  }, [selectedTehsils, layers.length]);

  useEffect(() => {
    if (!layers.length) return undefined;

    const mauzaLayer = layers.find(item =>
      item.name.toLowerCase().includes('mauza')
    );

    if (!selectedMauzas.length) {
      if (mauzaLayer && originalMauzaLayer.current) {
        const original = originalMauzaLayer.current;
        setLayers(current =>
          current.map(item =>
            item.id === original.id
              ? {
                  ...item,
                  is_visible: original.is_visible,
                  style: original.style,
                  preview_geojson: original.preview_geojson,
                }
              : item
          )
        );
      }
      return undefined;
    }

    if (!mauzaLayer) {
      setError('Mauza GIS layer was not found.');
      return undefined;
    }

    let active = true;

    async function showSelectedMauzas() {
      try {
        setError('');
        const geojson = await loadBoundaryData(mauzaLayer);

        if (!active) return;

        const results = selectedMauzas.map(name => ({
          name,
          feature: findNamedFeature(geojson, name, 'mauza'),
        }));
        const missing = results
          .filter(item => !item.feature)
          .map(item => item.name);
        if (missing.length) {
          setError(`Could not find ${missing.join(', ')} in the Mauza GIS boundary data.`);
          return;
        }

        const matchedFeatures = results.map(item => item.feature);
        const featureBounds = matchedFeatures
          .map(calculateBounds)
          .filter(Boolean);
        if (!featureBounds.length) {
          setError('Could not calculate the selected Mauza boundary.');
          return;
        }

        const bbox = [
          Math.min(...featureBounds.map(bound => bound[0])),
          Math.min(...featureBounds.map(bound => bound[1])),
          Math.max(...featureBounds.map(bound => bound[2])),
          Math.max(...featureBounds.map(bound => bound[3])),
        ];
        const original = originalMauzaLayer.current;

        setLayers(current =>
          current.map(item =>
            item.id === mauzaLayer.id
              ? {
                  ...item,
                  is_visible: true,
                  style: {
                    ...original?.style,
                    color: original?.style?.color || '#9a7b27',
                    fill_opacity: 0.12,
                    line_width: 2.5,
                    layer_opacity: 1,
                  },
                  preview_geojson: {
                    type: 'FeatureCollection',
                    features: matchedFeatures,
                  },
                }
              : item
          )
        );
        setZoomTarget({
          bbox,
          padding: 28,
          maxZoom: 16,
          duration: 250,
          token: Date.now(),
        });
      } catch (err) {
        if (active) setError(err.message);
      }
    }

    showSelectedMauzas();
    return () => {
      active = false;
    };
  }, [selectedMauzas, selectedTehsils.length, layers.length]);

  function updateDistrictSelection(districts) {
    setSelectedDistricts(districts);
    setSelectedTehsils([]);
    setSelectedMauzas([]);
  }

  function updateLayer(layerId, updates) {
    setLayers(current =>
      current.map(layer =>
        layer.id === layerId
          ? {
              ...layer,
              ...updates,
              ...(updates.style
                ? { style: { ...layer.style, ...updates.style } }
                : {}),
              ...(updates.land_information
                ? {
                    land_information: {
                      ...layer.land_information,
                      ...updates.land_information,
                    },
                  }
                : {}),
            }
          : layer
      )
    );
  }

  function openLayerAttributes(layerId) {
    setAttributeLayerId(layerId);
    updateLayer(layerId, { is_visible: true });
  }

  const districtLayer = layers.find(layer => /district/i.test(layer.name));
  const tehsilLayer = layers.find(layer => /tehsil/i.test(layer.name));
  const mauzaLayer = layers.find(layer => /mauza/i.test(layer.name));
  const selectedNamesByLayer = {
    ...(districtLayer ? { [districtLayer.id]: selectedDistricts } : {}),
    ...(tehsilLayer ? { [tehsilLayer.id]: selectedTehsils } : {}),
    ...(mauzaLayer ? { [mauzaLayer.id]: selectedMauzas } : {}),
  };
  const attributeLayer = layers.find(layer => layer.id === attributeLayerId);

  return (
    <div className="flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-[#e6ece7] text-slate-100">
      <LandSubHeader />

      <div className="relative min-h-0 flex-1">
        <main className="absolute inset-0">
          <MapPanel
            layers={layers}
            selectedLayer={null}
            onOpenAttributes={() => {}}
            zoomTarget={zoomTarget}
            showEmptyNotice={false}
            showStatusBanner={false}
            showLandControls
            verificationStatus={verificationStatus}
            initialCenter={LAND_MAP_CENTER}
            initialZoom={5.5}
          />

          <div className="absolute left-1/2 top-4 z-30 -translate-x-1/2 max-[1100px]:left-[382px] max-[1100px]:right-3 max-[1100px]:translate-x-0 max-sm:left-1/2 max-sm:right-auto max-sm:top-2 max-sm:w-[calc(100%-1rem)] max-sm:-translate-x-1/2">
            <LandFilters
              layers={layers}
              selectedDistricts={selectedDistricts}
              districtBoundaryReady={boundaryReady.district}
              tehsilBoundaryReady={boundaryReady.tehsil}
              onSelectionChange={updateDistrictSelection}
              onTehsilSelectionChange={setSelectedTehsils}
              onMauzaSelectionChange={setSelectedMauzas}
            />
          </div>

          <LeftToolbar
            activeTool={activeTool}
            onToolChange={tool => {
              setActiveTool(tool);
              setLayerManagerOpen(tool === 'layers' ? open => !open : true);
              if (tool === 'mauza') {
                const mauzaLayers = layers.filter(layer => /mauza/i.test(layer.name));
                setLayers(current =>
                  current.map(layer =>
                    /mauza/i.test(layer.name)
                      ? { ...layer, is_visible: true }
                      : layer
                  )
                );
                const targetLayer = mauzaLayers[0];
                if (targetLayer) {
                  setZoomTarget({
                    bbox: parseLayerBounds(targetLayer.bbox),
                    padding: 28,
                    maxZoom: 15,
                    duration: 300,
                    token: Date.now(),
                  });
                } else {
                  setError('Mauza GIS boundary layer was not found.');
                }
              }
            }}
          />

          {layerManagerOpen && (
            <LayerManager
              layers={layers}
              loading={loading}
              activeTool={activeTool}
              onClose={() => setLayerManagerOpen(false)}
              onLayerChange={updateLayer}
              verificationStatus={verificationStatus}
              onVerificationStatusChange={setVerificationStatus}
              selectedNamesByLayer={selectedNamesByLayer}
              onOpenAttributes={openLayerAttributes}
            />
          )}

          {attributeLayer && (
            <BoundaryAttributeTable
              layer={attributeLayer}
              onUpdated={(layerId, updatedAt) =>
                setLayers(current =>
                  current.map(layer =>
                    layer.id === layerId
                      ? { ...layer, updated_at: updatedAt || new Date().toISOString() }
                      : layer
                  )
                )
              }
              onClose={() => setAttributeLayerId(null)}
            />
          )}

          {(loading || error) && (
            <div
              className={`absolute left-20 top-[76px] z-20 flex max-w-[min(32rem,calc(100%-6rem))] items-center gap-2 rounded-md border px-3 py-2 text-sm shadow-lg ${
                error
                  ? 'border-red-300 bg-red-50 text-red-800'
                  : 'border-emerald-200 bg-white text-emerald-900'
              }`}
              role={error ? 'alert' : 'status'}
            >
              {error
                ? <AlertCircle size={16} />
                : <CheckCircle2 size={16} className="animate-pulse" />}
              <span>{error || 'Loading map layers...'}</span>
            </div>
          )}

        </main>
      </div>
    </div>
  );
}
