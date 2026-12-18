import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { api } from '../../api';
import { colorExpression, isDrawable, styleMode } from '../../symbology';

// The GIS Metaverse presentation uses the *Automation* backend as the sole data
// source. No legacy RUDA/Mapbox API endpoints or credentials are required.
const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };
const BASEMAPS = {
  streets: {
    name: 'OpenStreetMap',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '&copy; OpenStreetMap contributors',
  },
  satellite: {
    name: 'Esri World Imagery',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles &copy; Esri',
  },
  topographic: {
    name: 'Esri World Topographic',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Tiles &copy; Esri',
  },
};

const mapStyle = () => ({
  version: 8,
  name: 'GIS Automation Metaverse',
  glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
  sources: Object.fromEntries(Object.entries(BASEMAPS).map(([key, value]) => [
    `base-${key}`, { type: 'raster', tiles: value.tiles, tileSize: 256, attribution: value.attribution },
  ])),
  layers: Object.keys(BASEMAPS).map(key => ({
    id: `base-${key}`, type: 'raster', source: `base-${key}`,
    layout: { visibility: key === 'streets' ? 'visible' : 'none' },
  })),
});

const defaultCenter = [74.32, 31.52];
const srcId = id => `automation-src-${id}`;
const idsFor = id => [
  `automation-${id}-fill`, `automation-${id}-edge`, `automation-${id}-line`,
  `automation-${id}-circle`, `automation-${id}-label`, `automation-${id}-raster`,
];
const bounded = (number, lo, hi) => Math.max(lo, Math.min(hi, number));

function layerFilters(layer, filters) {
  if (!filters || String(layer.id) !== String(filters.layerId) || !filters.field || !filters.value.trim()) return null;
  // Attribute filtering is applied to the currently fetched WFS/GeoJSON features.
  return ['in', filters.value.trim().toLowerCase(),
    ['downcase', ['to-string', ['coalesce', ['get', filters.field], '']]]];
}

function drawLayer(map, item, filter) {
  const source = srcId(item.id);
  const drawIds = idsFor(item.id);
  const color = colorExpression(item, '#266f9a');
  const opacity = bounded(Number(item.style?.layer_opacity ?? 1) || 0, 0, 1);
  const withFilter = filter ? { filter } : {};

  if (item.geometry_type === 'Raster') {
    map.addSource(source, {
      type: 'raster', tileSize: 256,
      // Django validates this Web Mercator BBOX, and proxies WMS to GeoServer.
      tiles: [`/api/layers/${encodeURIComponent(item.id)}/tile/?v=${encodeURIComponent(item.version)}&bbox={bbox-epsg-3857}`],
      ...(Array.isArray(item.bbox) && item.bbox.length === 4 ? { bounds: item.bbox } : {}),
    });
    map.addLayer({ id: drawIds[5], source, type: 'raster',
      paint: { 'raster-opacity': (item.style?.raster_opacity ?? 1) * opacity } });
    return;
  }

  map.addSource(source, { type: 'geojson', data: EMPTY_COLLECTION });
  if (item.geometry_type === 'Polygon') {
    if (styleMode(item) !== 'outline') map.addLayer({ id: drawIds[0], source, type: 'fill',
      paint: { 'fill-color': color, 'fill-opacity': (item.style?.fill_opacity ?? .3) * opacity }, ...withFilter });
    map.addLayer({ id: drawIds[1], source, type: 'line',
      paint: { 'line-color': color, 'line-width': item.style?.line_width ?? 2,
        'line-opacity': opacity }, ...withFilter });
  } else if (item.geometry_type === 'Line') {
    map.addLayer({ id: drawIds[2], source, type: 'line',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': color, 'line-width': item.style?.line_width ?? 3,
        'line-opacity': opacity }, ...withFilter });
  } else {
    map.addLayer({ id: drawIds[3], source, type: 'circle',
      paint: { 'circle-color': color, 'circle-radius': item.style?.point_radius ?? 6,
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.2,
        'circle-opacity': opacity, 'circle-stroke-opacity': opacity }, ...withFilter });
  }

  if (item.show_labels && item.label_field && item.field_names?.includes(item.label_field)) {
    map.addLayer({ id: drawIds[4], source, type: 'symbol',
      minzoom: item.label_min_zoom ?? 10,
      layout: {
        'text-field': ['to-string', ['coalesce', ['get', item.label_field], '']],
        'text-size': item.label_size ?? 12,
        'text-font': ['Noto Sans Regular'],
        'text-anchor': item.geometry_type === 'Point' ? 'top' : 'center',
        'text-offset': item.geometry_type === 'Point' ? [0, .8] : [0, 0],
        'symbol-placement': item.geometry_type === 'Line' ? 'line' : 'point',
        'text-allow-overlap': false,
      },
      paint: { 'text-color': '#153829', 'text-halo-color': '#fff', 'text-halo-width': 1.8 },
      ...withFilter,
    });
  }
}

function safeBounds(raw) {
  const bbox = Array.isArray(raw) ? raw.map(Number)
    : typeof raw === 'string' ? raw.split(',').map(Number) : [];
  if (bbox.length !== 4 || bbox.some(n => !Number.isFinite(n))) return null;
  const [west, south, east, north] = bbox;
  if (west < -180 || east > 180 || south < -90 || north > 90 || west > east || south > north) return null;
  return bbox;
}

export default function MetaverseMap({
  layers = [], basemap = 'streets', filterSpec = null, focus = null,
  onFeatureSelect = () => {}, onMapReady = () => {}, onWarningsChange = () => {},
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerLookup = useRef(new Map());
  const onFeatureSelectRef = useRef(onFeatureSelect);
  const onMapReadyRef = useRef(onMapReady);
  const warningsRef = useRef(onWarningsChange);
  const [ready, setReady] = useState(false);
  const [viewport, setViewport] = useState(0);
  // RUDA-style drawing order: imagery below polygons, then lines, then points.
  const priority = { Raster: 0, Polygon: 1, Line: 2, Point: 3 };
  const visible = layers.filter(layer => layer.is_visible && isDrawable(layer))
    .sort((a, b) => (priority[a.geometry_type] ?? 4) - (priority[b.geometry_type] ?? 4));
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  onFeatureSelectRef.current = onFeatureSelect;
  onMapReadyRef.current = onMapReady;
  warningsRef.current = onWarningsChange;

  // Stable signatures stop unrelated toolbar/UI updates from re-creating map data.
  const drawSignature = useMemo(() => JSON.stringify(visible.map(item => [
    item.id, item.version, item.geometry_type, item.style, item.show_labels,
    item.label_field, item.label_min_zoom, item.label_size, item.land_information?.boundary_color,
  ])), [layers]);
  const dataSignature = useMemo(() => JSON.stringify(visible.filter(item => item.geometry_type !== 'Raster').map(item => [
    item.id, item.version, item.updated_at,
  ])), [layers]);

  useEffect(() => {
    if (!containerRef.current) return undefined;
    const map = new maplibregl.Map({
      container: containerRef.current, style: mapStyle(),
      center: defaultCenter, zoom: 10.6, maxPitch: 60,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl(), 'top-right');
    map.addControl(new maplibregl.FullscreenControl(), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 150 }), 'bottom-left');
    const onLoad = () => { setReady(true); onMapReadyRef.current(map); };
    const onMove = () => setViewport(current => current + 1);
    map.on('load', onLoad);
    map.on('moveend', onMove);
    map.on('click', event => {
      const active = [...layerLookup.current.keys()].filter(id => map.getLayer(id));
      if (!active.length) return;
      const found = map.queryRenderedFeatures(event.point, { layers: active });
      const feature = found[0];
      if (!feature) return;
      const layer = layerLookup.current.get(feature.layer.id);
      if (layer) onFeatureSelectRef.current({
        layerId: layer.id,
        properties: feature.properties || {},
        featureId: feature.id ?? null,
        coordinates: event.lngLat.toArray(),
      });
    });
    map.on('mousemove', event => {
      const active = [...layerLookup.current.keys()].filter(id => map.getLayer(id));
      map.getCanvas().style.cursor = active.length && map.queryRenderedFeatures(event.point, { layers: active }).length
        ? 'pointer' : '';
    });
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => map.resize()) : null;
    observer?.observe(containerRef.current);
    return () => {
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      layerLookup.current.clear();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    Object.keys(BASEMAPS).forEach(key => {
      if (map.getLayer(`base-${key}`)) map.setLayoutProperty(`base-${key}`, 'visibility', key === basemap ? 'visible' : 'none');
    });
  }, [ready, basemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    layerLookup.current.clear();
    // Clear only Automation-managed sources/layers. Never touch base maps.
    const styleLayers = map.getStyle()?.layers || [];
    [...styleLayers].reverse().forEach(entry => {
      if (entry.id.startsWith('automation-') && map.getLayer(entry.id)) map.removeLayer(entry.id);
    });
    for (const name of Object.keys(map.getStyle()?.sources || {})) {
      if (name.startsWith('automation-src-') && map.getSource(name)) map.removeSource(name);
    }
    for (const item of visibleRef.current) {
      try {
        drawLayer(map, item, layerFilters(item, filterSpec));
        for (const id of idsFor(item.id).filter(id => map.getLayer(id) && !id.endsWith('-label') && !id.endsWith('-raster'))) {
          layerLookup.current.set(id, item);
        }
      } catch (e) {
        warningsRef.current(`${item.name}: map style error (${e.message})`);
      }
    }
    // First data fetch is triggered by drawSignature changing below.
  }, [drawSignature, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const item of visibleRef.current) {
      const filter = layerFilters(item, filterSpec);
      for (const id of idsFor(item.id)) {
        if (map.getLayer(id) && !id.endsWith('-raster')) map.setFilter(id, filter);
      }
    }
  }, [filterSpec, drawSignature, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return undefined;
    const viewportBBox = map.getBounds();
    const bbox = [
      bounded(viewportBBox.getWest(), -180, 180), bounded(viewportBBox.getSouth(), -90, 90),
      bounded(viewportBBox.getEast(), -180, 180), bounded(viewportBBox.getNorth(), -90, 90),
    ];
    if (bbox[0] >= bbox[2] || bbox[1] >= bbox[3]) return undefined;
    const controller = new AbortController();
    const requests = visibleRef.current.filter(item => item.geometry_type !== 'Raster');
    if (!requests.length) { warningsRef.current(''); return undefined; }
    Promise.all(requests.map(async item => {
      try {
        const data = await api.geojson(item.id, bbox.map(n => n.toFixed(6)).join(','), controller.signal);
        if (controller.signal.aborted) return null;
        const source = map.getSource(srcId(item.id));
        if (source && data?.type === 'FeatureCollection' && Array.isArray(data.features)) source.setData(data);
        return data?.meta?.truncated ? `${item.name}: preview capped by backend (10,000 features per request)` : null;
      } catch (e) {
        return e.name === 'AbortError' ? null : `Could not load ${item.name}: ${e.message}`;
      }
    })).then(errors => {
      if (!controller.signal.aborted) warningsRef.current(errors.filter(Boolean).join(' • '));
    });
    return () => controller.abort();
  }, [ready, drawSignature, dataSignature, viewport]);

  useEffect(() => {
    const map = mapRef.current;
    const bbox = safeBounds(focus?.bbox);
    if (!map || !ready || !bbox) return;
    const [west, south, east, north] = bbox;
    if (west === east && south === north) map.flyTo({ center: [west, south], zoom: 16, duration: 750 });
    else map.fitBounds([[west, south], [east, north]], { padding: 90, duration: 750, maxZoom: 16 });
  }, [focus, ready]);

  return <div className="mv-map-canvas" ref={containerRef} aria-label="GIS Metaverse map" />;
}

export { BASEMAPS, safeBounds };
