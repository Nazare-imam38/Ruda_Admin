import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { api } from '../../api';
import MapPanel from '../../components/MapPanel';
import ParcelPanel from '../../src/pages/Mapview/ParcelPanel.jsx';
import LandFilters from './components/LandFilters';
import LandSubHeader from './components/LandSubHeader';
import LayerManager from './components/LeftToolbar/LayerManager';
import LeftToolbar from './components/LeftToolbar/LeftToolbar';
import BoundaryAttributeTable from './components/AdministrativeBoundaries/BoundaryAttributeTable';
import { matchesVerificationStatus } from './components/AdministrativeBoundaries/boundaryStatus';

const LAND_MAP_CENTER = [69.3, 31.2];
const boundaryDataCache = new Map();

function findNamedFeatures(geojson, name, kind) {
  const expectedName = name.trim().toLowerCase();
  return (geojson?.features || []).filter(feature => {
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

function selectedAreaOutline(features) {
  const edges = new Map();
  const pointKey = point => point.map(value => Number(value).toFixed(7)).join(',');

  function addRing(ring) {
    for (let index = 0; index < ring.length - 1; index += 1) {
      const start = ring[index];
      const end = ring[index + 1];
      const startKey = pointKey(start);
      const endKey = pointKey(end);
      const key = startKey < endKey
        ? `${startKey}|${endKey}`
        : `${endKey}|${startKey}`;
      const edge = edges.get(key);
      if (edge) edge.count += 1;
      else edges.set(key, { count: 1, coordinates: [start, end] });
    }
  }

  function addPolygon(coordinates) {
    coordinates.forEach(addRing);
  }

  features.forEach(feature => {
    const geometry = feature.geometry;
    if (geometry?.type === 'Polygon') addPolygon(geometry.coordinates);
    if (geometry?.type === 'MultiPolygon') geometry.coordinates.forEach(addPolygon);
  });

  const boundaryEdges = [...edges.values()]
    .filter(edge => edge.count === 1)
    .map(edge => edge.coordinates);
  if (!boundaryEdges.length) return features;

  return [{
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiLineString', coordinates: boundaryEdges },
  }];
}

function findParcelFeatures(geojson, field, value, relatedField, relatedValues = []) {
  const expectedValue = value == null
    ? null
    : String(value).trim().toLowerCase();
  const expectedRelatedValues = new Set(relatedValues.map(item =>
    String(item ?? '').trim().toLowerCase()
  ));
  return (geojson?.features || []).filter(feature => {
    const featureValue = String(feature.properties?.[field] ?? '')
      .trim()
      .toLowerCase();
    const relatedValue = String(feature.properties?.[relatedField] ?? '')
      .trim()
      .toLowerCase();
    return (
      (expectedValue === null || featureValue === expectedValue) &&
      (!relatedField || !expectedRelatedValues.size || expectedRelatedValues.has(relatedValue))
    );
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

function combineBounds(bounds) {
  const validBounds = bounds.filter(Boolean);
  if (!validBounds.length) return null;
  return [
    Math.min(...validBounds.map(bound => bound[0])),
    Math.min(...validBounds.map(bound => bound[1])),
    Math.max(...validBounds.map(bound => bound[2])),
    Math.max(...validBounds.map(bound => bound[3])),
  ];
}

function selectedBoundaryBounds(layers, names, kind) {
  return combineBounds(layers.flatMap(layer =>
    names.flatMap(name =>
      findNamedFeatures(layer.preview_geojson, name, kind).map(calculateBounds)
    )
  ));
}

function calculateArea(feature) {
  const rings = [];

  function collectRings(geometry) {
    if (geometry?.type === 'Polygon') {
      rings.push(...geometry.coordinates);
    } else if (geometry?.type === 'MultiPolygon') {
      geometry.coordinates.forEach(polygon => rings.push(...polygon));
    }
  }

  function ringArea(ring) {
    let area = 0;
    for (let index = 0; index < ring.length; index += 1) {
      const current = ring[index];
      const next = ring[(index + 1) % ring.length];
      const longitude = current[0] * Math.PI / 180;
      const latitude = current[1] * Math.PI / 180;
      const nextLongitude = next[0] * Math.PI / 180;
      const nextLatitude = next[1] * Math.PI / 180;
      area += (nextLongitude - longitude) *
        (2 + Math.sin(latitude) + Math.sin(nextLatitude));
    }
    return area;
  }

  collectRings(feature?.geometry);
  const area = rings.reduce((total, ring) => total + ringArea(ring), 0);
  return Math.abs(area * 6378137 * 6378137 / 2);
}

function createParcelPanelFeature(feature, {
  value,
  source,
  selectedMauzas,
  verificationStatus,
  viewBy,
}) {
  const properties = feature.properties || {};
  const khasraNo = [
    value,
    source?.field ? properties[source.field] : null,
    properties.kh,
    properties.KH,
    properties.k,
    properties.K,
    properties.khasra,
    properties.khasra_no,
    properties.khasra_id,
    properties.join_shp,
  ].find(item =>
    item !== undefined &&
    item !== null &&
    String(item).trim() !== '' &&
    String(item).trim() !== '0'
  );
  const areaSquareMetres = calculateArea(feature);

  return {
    ...feature,
    id: properties.gid ?? feature.id,
    properties: {
      ...properties,
      ...(khasraNo === undefined ? {} : { kh: khasraNo }),
      _area_m2: areaSquareMetres,
      _area_acres: areaSquareMetres / 4046.8564224,
      mauza_name: selectedMauzas.length === 1
        ? selectedMauzas[0]
        : properties.mauza_name ?? properties.mauza,
      ...(properties.mauza_id == null && source?.relatedField
        ? { mauza_id: properties[source.relatedField] }
        : {}),
      _layerType: viewBy,
      _verification_status: verificationStatus,
    },
  };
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

function loadSelectedMauzaBoundaryData(layer, names, bbox = layer.bbox) {
  const fields = layer.field_names || [];
  const configured = layer.land_information?.name_field || layer.label_field;
  const field = fields.includes(configured)
    ? configured
    : fields.find(item => item.trim().toLowerCase() === 'mauza') ||
      fields.find(item => item.toLowerCase().includes('mauza')) ||
      fields.find(item => item.trim().toLowerCase() === 'name');
  if (!field) return api.geojson(layer.id, parseLayerBounds(bbox).join(','));
  const normalizedBbox = parseLayerBounds(bbox).join(',');
  const cacheKey = `selected:${layer.id}:${layer.version ?? ''}:${layer.updated_at ?? ''}:${field}:${names.map(name => name.toLowerCase()).sort().join('|')}:${normalizedBbox}`;
  const cached = boundaryDataCache.get(cacheKey);
  if (cached) return cached;
  const request = api.geojson(
    layer.id,
    normalizedBbox,
    undefined,
    { field, values: names },
  );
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
  const [selectedParcel, setSelectedParcel] = useState(null);
  const [parcelOverlay, setParcelOverlay] = useState(null);
  const [mapSelectedParcelFeature, setMapSelectedParcelFeature] = useState(null);
  const [parcelPanelOpen, setParcelPanelOpen] = useState(false);
  const [featurePopupDismissSignal, setFeaturePopupDismissSignal] = useState(0);
  const [mauzaParcelSources, setMauzaParcelSources] = useState([]);
  const [mauzaParcelOverlay, setMauzaParcelOverlay] = useState(null);
  const [boundaryReady, setBoundaryReady] = useState({
    district: false,
    tehsil: false,
  });
  const [zoomTarget, setZoomTarget] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTool, setActiveTool] = useState(null);
  const [measurementTool, setMeasurementTool] = useState(null);
  const [layerManagerOpen, setLayerManagerOpen] = useState(false);
  const [basemap, setBasemap] = useState('streets');
  const [drawAOIEnabled, setDrawAOIEnabled] = useState(false);
  const [aoiPoints, setAoiPoints] = useState([]);
  const [aoiComplete, setAoiComplete] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState(['verified']);
  const [attributeLayerId, setAttributeLayerId] = useState(null);
  const originalBoundaryLayers = useRef(new Map());
  const districtZoomTarget = useRef(null);
  const updateParcelSelection = useCallback(parcel => {
    setSelectedParcel(parcel);
    setMapSelectedParcelFeature(null);
    setParcelPanelOpen(Boolean(parcel?.viewBy === 'khasra'));
    setFeaturePopupDismissSignal(signal => signal + 1);
  }, []);
  const handleMapFeatureClick = useCallback(hits => {
    const hit = hits.find(feature => {
      const layerId = feature.layer.id.split('-').slice(1).join('-');
      const layer = layers.find(item => String(item.id) === layerId);
      return /khasra/i.test(layer?.name || '');
    });
    if (!hit) return false;

    const layerId = hit.layer.id.split('-').slice(1).join('-');
    const source = mauzaParcelSources.find(item =>
      String(item.layerId) === layerId
    );
    const hitProperties = hit.properties || {};
    const parcelValue = source?.field
      ? hitProperties[source.field]
      : undefined;
    const fullFeature = (mauzaParcelOverlay?.get(layerId) || []).find(feature => {
      const properties = feature.properties || {};
      if (
        hit.id != null &&
        feature.id != null &&
        String(hit.id) === String(feature.id)
      ) {
        return true;
      }
      return source?.field &&
        parcelValue != null &&
        String(properties[source.field]) === String(parcelValue) &&
        (!source.relatedField ||
          String(properties[source.relatedField]) ===
            String(hitProperties[source.relatedField]));
    });
    const selectedFeature = fullFeature || hit;
    const panelFeature = createParcelPanelFeature(selectedFeature, {
      value: parcelValue,
      source,
      selectedMauzas,
      verificationStatus,
      viewBy: 'khasra',
    });
    setMapSelectedParcelFeature(panelFeature);
    const bounds = calculateBounds(selectedFeature);
    if (bounds) {
      setZoomTarget({
        bbox: bounds,
        padding: 64,
        maxZoom: 19,
        duration: 350,
        token: Date.now(),
      });
    }
    setParcelPanelOpen(true);
    setFeaturePopupDismissSignal(signal => signal + 1);
    return true;
  }, [
    layers,
    mauzaParcelOverlay,
    mauzaParcelSources,
    selectedMauzas,
    verificationStatus,
  ]);

  useEffect(() => {
    let active = true;

    function prepareBoundary(boundaryLayers, kind) {
      if (!boundaryLayers.length) {
        setBoundaryReady(current => ({ ...current, [kind]: true }));
        return;
      }

      Promise.all(boundaryLayers.map(async layer => {
        try {
          await loadBoundaryData(layer);
        } catch (err) {
          if (active) {
            setError(`Could not prepare ${layer.name} boundary: ${err.message}`);
          }
        }
      })).then(() => {
        if (active) setBoundaryReady(current => ({ ...current, [kind]: true }));
      });
    }

    api.layers()
      .then(list => {
        if (!active) return;

        const initialLayers = list.map(layer =>
          /mauza/i.test(layer.name)
            ? { ...layer, is_visible: false }
            : layer
        );
        const districtLayers = initialLayers.filter(item =>
          item.name.toLowerCase().includes('district')
        );
        const tehsilLayers = initialLayers.filter(item =>
          item.name.toLowerCase().includes('tehsil')
        );
        originalBoundaryLayers.current = new Map(
          initialLayers.map(layer => [layer.id, {
            style: layer.style,
            preview_geojson: layer.preview_geojson,
          }])
        );
        setLayers(initialLayers);
        prepareBoundary(districtLayers, 'district');
        prepareBoundary(tehsilLayers, 'tehsil');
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

    const districtLayers = layers.filter(item =>
      item.name.toLowerCase().includes('district')
    );
    const districtLayerIds = new Set(districtLayers.map(layer => layer.id));

    if (!selectedDistricts.length) {
      districtZoomTarget.current = null;
      setLayers(current => current.map(item => {
        const original = originalBoundaryLayers.current.get(item.id);
        return districtLayerIds.has(item.id) && original
          ? {
              ...item,
              style: original.style,
              preview_geojson: original.preview_geojson,
            }
          : item;
      }));
      setError('');
      setZoomTarget(null);
      return undefined;
    }

    if (!districtLayers.length) {
      setError('District GIS layer was not found.');
      return undefined;
    }

    let active = true;

    async function zoomToDistrict() {
      try {
        setError('');
        const layerData = await Promise.all(districtLayers.map(async layer => ({
          layer,
          geojson: await loadBoundaryData(layer),
        })));
        if (!active) return;

        const featuresByLayer = new Map(
          districtLayers.map(layer => [layer.id, []])
        );
        const missing = selectedDistricts.filter(name => {
          let found = false;
          layerData.forEach(({ layer, geojson }) => {
            const features = findNamedFeatures(geojson, name, 'district');
            if (features.length) {
              featuresByLayer.get(layer.id).push(...features);
              found = true;
            }
          });
          return !found;
        });
        if (missing.length) {
          setError(`Could not find ${missing.join(', ')} in the District GIS boundary data.`);
          return;
        }

        const matchedFeatures = [...featuresByLayer.values()].flat();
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

        setLayers(current =>
          current.map(item => {
            if (!districtLayerIds.has(item.id)) return item;
            const original = originalBoundaryLayers.current.get(item.id);
            const features = selectedAreaOutline(featuresByLayer.get(item.id));
            return {
              ...item,
              style: {
                ...original?.style,
                color: '#d99000',
                fill_opacity: 0.06,
                line_width: 2.5,
                layer_opacity: 1,
              },
              preview_geojson: { type: 'FeatureCollection', features },
            };
          })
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

    const tehsilLayers = layers.filter(item =>
      item.name.toLowerCase().includes('tehsil')
    );
    const tehsilLayerIds = new Set(tehsilLayers.map(layer => layer.id));
    if (!selectedTehsils.length) {
      setLayers(current => current.map(item => {
        const original = originalBoundaryLayers.current.get(item.id);
        return tehsilLayerIds.has(item.id) && original
          ? {
              ...item,
              style: original.style,
              preview_geojson: original.preview_geojson,
            }
          : item;
      }));
      setZoomTarget(selectedDistricts.length ? districtZoomTarget.current : null);
      return undefined;
    }

    if (!tehsilLayers.length) {
      setError('Tehsil GIS layer was not found.');
      return undefined;
    }

    let active = true;

    async function showSelectedTehsils() {
      try {
        setError('');
        const layerData = await Promise.all(tehsilLayers.map(async layer => ({
          layer,
          geojson: await loadBoundaryData(layer),
        })));
        if (!active) return;

        const featuresByLayer = new Map(tehsilLayers.map(layer => [layer.id, []]));
        const missing = selectedTehsils.filter(name => {
          let found = false;
          layerData.forEach(({ layer, geojson }) => {
            const features = findNamedFeatures(geojson, name, 'tehsil');
            if (features.length) {
              featuresByLayer.get(layer.id).push(...features);
              found = true;
            }
          });
          return !found;
        });
        if (missing.length) {
          setError(`Could not find ${missing.join(', ')} in the Tehsil GIS boundary data.`);
          return;
        }

        const matchedFeatures = [...featuresByLayer.values()].flat();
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
        setLayers(current =>
          current.map(item => {
            if (!tehsilLayerIds.has(item.id)) return item;
            const original = originalBoundaryLayers.current.get(item.id);
            const features = featuresByLayer.get(item.id);
            return {
              ...item,
              style: {
                ...original?.style,
                color: '#087f68',
                fill_opacity: 0.06,
                line_width: 3,
                layer_opacity: 1,
              },
              preview_geojson: { type: 'FeatureCollection', features },
            };
          })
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

    const mauzaLayers = layers.filter(item =>
      item.name.toLowerCase().includes('mauza')
    );
    const mauzaLayerIds = new Set(mauzaLayers.map(layer => layer.id));

    if (!selectedMauzas.length) {
      setLayers(current => current.map(item => {
        const original = originalBoundaryLayers.current.get(item.id);
        return mauzaLayerIds.has(item.id) && original
          ? {
              ...item,
              style: original.style,
              preview_geojson: original.preview_geojson,
            }
          : item;
      }));
      return undefined;
    }

    if (!mauzaLayers.length) {
      setError('Mauza GIS layer was not found.');
      return undefined;
    }

    let active = true;

    async function showSelectedMauzas() {
      try {
        setError('');
        const tehsilLayers = layers.filter(layer => /tehsil/i.test(layer.name));
        const tehsilBbox = selectedBoundaryBounds(
          tehsilLayers,
          selectedTehsils,
          'tehsil',
        );
        const layerData = await Promise.all(mauzaLayers.map(async layer => ({
          layer,
          geojson: await loadSelectedMauzaBoundaryData(
            layer,
            selectedMauzas,
            '-180,-90,180,90',
          ),
        })));
        if (!active) return;

        const featuresByLayer = new Map(mauzaLayers.map(layer => [layer.id, []]));
        const missing = selectedMauzas.filter(name => {
          let found = false;
          layerData.forEach(({ layer, geojson }) => {
            const features = findNamedFeatures(geojson, name, 'mauza');
            if (features.length) {
              featuresByLayer.get(layer.id).push(...features);
              found = true;
            }
          });
          return !found;
        });
        if (missing.length) {
          setError(`Could not find ${missing.join(', ')} in the Mauza GIS boundary data.`);
          return;
        }

        const matchedFeatures = [...featuresByLayer.values()].flat();
        const featureBounds = matchedFeatures
          .map(calculateBounds)
          .filter(Boolean);
        if (!featureBounds.length) {
          setError('Could not calculate the selected Mauza boundary.');
          return;
        }

        const bbox = [
          ...combineBounds(featureBounds),
        ];
        setLayers(current =>
          current.map(item => {
            if (!mauzaLayerIds.has(item.id)) return item;
            const original = originalBoundaryLayers.current.get(item.id);
            const features = featuresByLayer.get(item.id);
            return {
              ...item,
              style: {
                ...original?.style,
                color: original?.style?.color || '#9a7b27',
                fill_opacity: 0.12,
                line_width: 2.5,
                layer_opacity: 1,
              },
              preview_geojson: { type: 'FeatureCollection', features },
            };
          })
        );
        setZoomTarget({
          bbox,
          padding: 28,
          maxZoom: 15.3,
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

    useEffect(() => {
    setMauzaParcelOverlay(null);
    if (!selectedMauzas.length || !mauzaParcelSources.length) return undefined;

    const controller = new AbortController();

    async function loadMauzaKhasras() {
      try {
        const overlay = new Map();
        await Promise.all(mauzaParcelSources.map(async source => {
          const layer = layers.find(item => String(item.id) === String(source.layerId));
          if (!layer || !source.relatedField || !source.relatedValues?.length) return;

          const geojson = await api.geojson(
            layer.id,
            '-180,-90,180,90',
            controller.signal,
            { field: source.relatedField, values: source.relatedValues },
          );
          if (geojson.features?.length) overlay.set(layer.id, geojson.features);
        }));
        if (!controller.signal.aborted) setMauzaParcelOverlay(overlay);
      } catch (err) {
        if (err.name !== 'AbortError') setError(`Could not load khasras: ${err.message}`);
      }
    }

    loadMauzaKhasras();
    return () => controller.abort();
  }, [mauzaParcelSources, selectedMauzas, layers.length]);
  
  useEffect(() => {
    if (!selectedParcel) {
      setParcelOverlay(null);
      return undefined;
    }

    let active = true;

    async function showSelectedParcel() {
      try {
        setParcelOverlay(null);
        setError('');
        const sourceLayers = selectedParcel.sources.map(source => {
          const layer = layers.find(item =>
            String(item.id) === String(source.layerId)
          );
          if (!layer) {
            throw new Error('The selected parcel boundary layer is no longer available.');
          }
          return {
            layer,
            field: source.field,
            relatedField: source.relatedField,
            relatedValues: source.relatedValues,
          };
        });
        const parcelData = await Promise.all(sourceLayers.map(async source => ({
          ...source,
          geojson: await api.geojson(
            source.layer.id,
            '',
            undefined,
            {
              field: source.relatedField,
              values: source.relatedValues,
              matchField: source.field,
              matchValue: selectedParcel.value,
            },
          ),
        })));
        if (!active) return;

        const featuresByLayer = new Map();
        parcelData.forEach(({ layer, field, relatedField, relatedValues, geojson }) => {
          const features = findParcelFeatures(
            geojson,
            field,
            selectedParcel.value,
            relatedField,
            relatedValues
          );
          if (features.length) featuresByLayer.set(layer.id, features);
        });
        const matchedFeatures = [...featuresByLayer.values()].flat();
        if (!matchedFeatures.length) {
          throw new Error(
            `Could not find ${selectedParcel.viewBy} ${selectedParcel.value} in the selected Mauza.`
          );
        }

        const parcelBounds = matchedFeatures.map(calculateBounds).filter(Boolean);
        if (!parcelBounds.length) {
          throw new Error('Could not calculate the selected parcel boundary.');
        }
        const [featureLayerId, [feature]] = [...featuresByLayer.entries()]
          .find(([, features]) => features.length);
        const source = selectedParcel.sources.find(item =>
          String(item.layerId) === String(featureLayerId)
        );
        setParcelOverlay({
          featuresByLayer,
          feature: createParcelPanelFeature(feature, {
            value: selectedParcel.value,
            source,
            selectedMauzas,
            verificationStatus,
            viewBy: selectedParcel.viewBy,
          }),
        });
        setZoomTarget({
          bbox: [
            ...combineBounds(parcelBounds),
          ],
          padding: 36,
          maxZoom: 19,
          duration: 250,
          token: Date.now(),
        });
      } catch (err) {
        if (active) {
          setParcelOverlay(null);
          setError(err.message);
        }
      }
    }

    showSelectedParcel();
    return () => {
      active = false;
    };
  }, [selectedParcel, selectedMauzas, layers.length]);

  function updateDistrictSelection(districts) {
    setSelectedDistricts(districts);
    setSelectedTehsils([]);
    setSelectedMauzas([]);
    setSelectedParcel(null);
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

  const districtLayers = layers.filter(layer => /district/i.test(layer.name));
  const tehsilLayers = layers.filter(layer => /tehsil/i.test(layer.name));
  const mauzaLayers = layers.filter(layer => /mauza/i.test(layer.name));
  const selectedNamesByLayer = {
    ...Object.fromEntries(districtLayers.map(layer => [layer.id, selectedDistricts])),
    ...Object.fromEntries(tehsilLayers.map(layer => [layer.id, selectedTehsils])),
    ...Object.fromEntries(mauzaLayers.map(layer => [layer.id, selectedMauzas])),
  };
  const attributeLayer = layers.find(layer => layer.id === attributeLayerId);
  const selectedParcelFeature = mapSelectedParcelFeature ||
    (selectedParcel?.viewBy === 'khasra' &&
      parcelOverlay?.feature?.properties?.kh === selectedParcel.value
      ? parcelOverlay.feature
      : null);
  const selectedBoundaryLayerIds = new Set([
    ...(selectedDistricts.length ? districtLayers.map(layer => layer.id) : []),
    ...(selectedTehsils.length ? tehsilLayers.map(layer => layer.id) : []),
    ...(selectedMauzas.length ? mauzaLayers.map(layer => layer.id) : []),
  ]);
  const mapLayers = layers
    .filter(layer => matchesVerificationStatus(layer, verificationStatus))
    .map(layer => {
      const parcelFeatures = selectedParcel
        ? parcelOverlay?.featuresByLayer.get(layer.id)
        : mauzaParcelOverlay?.get(layer.id);
      if (parcelFeatures) {
        const parcelSource = (selectedParcel?.sources || mauzaParcelSources)
          .find(source => String(source.layerId) === String(layer.id));
        return {
          ...layer,
          is_visible: true,
          show_labels: Boolean(parcelSource?.field),
          label_field: parcelSource?.field || layer.label_field,
          label_min_zoom: selectedParcel ? 10 : 14,
          label_size: 12,
          label_allow_overlap: Boolean(selectedParcel),
          land_information: {
            ...layer.land_information,
            boundary_color: selectedParcel
              ? layer.land_information?.boundary_color || layer.style?.color || '#15803d'
              : '#16a34a',
          },
          style: {
            ...layer.style,
            color: selectedParcel ? layer.style?.color || '#15803d' : '#16a34a',
            fill_opacity: selectedParcel ? 0.04 : 0.01,
            line_width: selectedParcel ? 3 : 1,
            layer_opacity: 1,
          },
          preview_geojson: {
            type: 'FeatureCollection',
            features: parcelFeatures,
          },
        };
      }
      return selectedBoundaryLayerIds.has(layer.id)
        ? { ...layer, is_visible: true }
        : layer;
    });

  return (
    <div className="land-information-page flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-[#e6ece7] text-slate-100">
      <LandSubHeader />

      <div className="relative min-h-0 flex-1">
        <main className="absolute inset-0">
          <MapPanel
            layers={mapLayers}
            selectedLayer={null}
            onOpenAttributes={() => {}}
            zoomTarget={zoomTarget}
            showEmptyNotice={false}
            showStatusBanner={false}
            showLandControls
            verificationStatus={verificationStatus}
            measurementTool={measurementTool}
            basemap={basemap}
            drawAOIEnabled={drawAOIEnabled}
            aoiPoints={aoiPoints}
            aoiComplete={aoiComplete}
            onAOIPointsChange={setAoiPoints}
            onAOIComplete={() => {
              setAoiComplete(true);
              setDrawAOIEnabled(false);
            }}
            onFeatureClick={handleMapFeatureClick}
            featurePopupDismissSignal={featurePopupDismissSignal}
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
              onParcelSelectionChange={updateParcelSelection}
              onMauzaParcelSourcesChange={setMauzaParcelSources}
            />
          </div>

          <LeftToolbar
            activeTool={activeTool}
            onToolChange={tool => {
              setActiveTool(tool);
              if (tool !== 'tools') setMeasurementTool(null);
              if (tool !== 'aoi') setDrawAOIEnabled(false);
              setLayerManagerOpen(tool === 'layers' ? open => !open : true);
              if (tool === 'mauza') {
                setLayers(current =>
                  current.map(layer =>
                    /mauza/i.test(layer.name)
                      ? { ...layer, is_visible: true }
                      : layer
                  )
                );
                if (mauzaLayers.length) {
                  const bounds = mauzaLayers.map(layer =>
                      parseLayerBounds(layer.bbox)
                  );
                  setZoomTarget({
                      bbox: [
                        Math.min(...bounds.map(bound => bound[0])),
                        Math.min(...bounds.map(bound => bound[1])),
                        Math.max(...bounds.map(bound => bound[2])),
                        Math.max(...bounds.map(bound => bound[3])),
                      ],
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
              onClose={() => {
                setLayerManagerOpen(false);
                setMeasurementTool(null);
                setDrawAOIEnabled(false);
              }}
              onLayerChange={updateLayer}
              verificationStatus={verificationStatus}
              onVerificationStatusChange={status => {
                setVerificationStatus(current =>
                  current.includes(status)
                    ? current.filter(item => item !== status)
                    : [...current, status]
                );
                setAttributeLayerId(null);
              }}
              selectedNamesByLayer={selectedNamesByLayer}
              onOpenAttributes={openLayerAttributes}
              measurementTool={measurementTool}
              onMeasurementToolChange={tool => setMeasurementTool(current =>
                current === tool ? null : tool
              )}
              basemap={basemap}
              onBasemapChange={setBasemap}
              drawAOIEnabled={drawAOIEnabled}
              aoiVertexCount={aoiPoints.length}
              onDrawAOIToggle={() => {
                if (!drawAOIEnabled) {
                  setAoiPoints([]);
                  setAoiComplete(false);
                  setDrawAOIEnabled(true);
                } else {
                  setDrawAOIEnabled(false);
                }
              }}
              onDrawAOIFinish={() => {
                if (aoiPoints.length >= 3) {
                  setAoiComplete(true);
                  setDrawAOIEnabled(false);
                }
              }}
              onDrawAOIClear={() => {
                setDrawAOIEnabled(false);
                setAoiPoints([]);
                setAoiComplete(false);
              }}
              onImportLayer={layer => {
                setLayers(current => [...current, layer]);
              }}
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
        <ParcelPanel
          parcel={selectedParcelFeature}
          isOpen={parcelPanelOpen && Boolean(selectedParcelFeature)}
          onClose={() => setParcelPanelOpen(false)}
          boundaryStatus={verificationStatus}
          selectedMauzas={selectedMauzas}
        />
      </div>
    </div>
  );
}
