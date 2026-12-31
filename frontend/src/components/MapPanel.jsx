import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './layer-warnings.css';
import { api } from '../api';
import { BASEMAPS } from '../pages/LandInformation/components/LeftToolbar/mapBasemaps';

const STYLE = {
  version: 8,
  name: 'RUDA Land Information basemaps',
  glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
  sources: Object.fromEntries(BASEMAPS.map(item => [
    `basemap-${item.id}`,
    { type: 'raster', tileSize: 256, tiles: item.tiles, attribution: item.attribution },
  ])),
  layers: BASEMAPS.map(item => ({
    id: `basemap-${item.id}`,
    type: 'raster',
    source: `basemap-${item.id}`,
    layout: { visibility: item.id === 'streets' ? 'visible' : 'none' },
  })),
};
const DEFAULT_CENTER = [74.32, 31.52];

const sourceId = (id) => `data-${id}`;
const drawIds = (id) => [`fill-${id}`, `outline-${id}`, `line-${id}`, `point-${id}`, `label-${id}`, `raster-${id}`];

function sphericalAreaSquareMeters(points) {
  const radius = 6371008.8;
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [longitude1, latitude1] = points[index];
    const [longitude2, latitude2] = points[(index + 1) % points.length];
    area += (longitude2 - longitude1) * Math.PI / 180 *
      (2 + Math.sin(latitude1 * Math.PI / 180) + Math.sin(latitude2 * Math.PI / 180));
  }
  return Math.abs(area * radius * radius / 2);
}

function initialBearingDegrees(start, end) {
  const [longitude1, latitude1] = start.map(value => value * Math.PI / 180);
  const [longitude2, latitude2] = end.map(value => value * Math.PI / 180);
  const deltaLongitude = longitude2 - longitude1;
  const y = Math.sin(deltaLongitude) * Math.cos(latitude2);
  const x = Math.cos(latitude1) * Math.sin(latitude2) -
    Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(deltaLongitude);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function verificationFilter(item, status) {
  const config = item.land_information || {};
  const selectedStatuses = Array.isArray(status) ? status : status ? [status] : [];
  const included = config.show_in_administrative_boundary ??
    /district|tehsil|mauza|khasra|possession|awarded|boundary|cadastral/i.test(item.name);
  if (selectedStatuses.includes('verified') && selectedStatuses.includes('unverified')) return null;
  const value = selectedStatuses.includes('verified')
    ? config.verified_value
    : selectedStatuses.includes('unverified')
      ? config.unverified_value
      : undefined;

  if (!included || !status || !config.verification_field || value === undefined || value === '') {
    return null;
  }

  return [
    '==',
    ['to-string', ['get', config.verification_field]],
    String(value),
  ];
}

function boundaryColor(item, verificationStatus) {
  const layerName = `${item.name} ${item.table_name || ''} ${item.land_information?.display_name || ''}`;
  if (/khasra|kharsa/i.test(layerName) && verificationStatus) {
    return verificationStatus === 'unverified' ? '#dc2626' : '#16a34a';
  }
  return item.land_information?.boundary_color ||
    (/district/i.test(item.name)
      ? '#d99000'
      : /tehsil/i.test(item.name)
        ? '#1d4ed8'
        : item.style?.color || '#2563eb');
}
const usesWms = item => item.name.toLowerCase() === 'mauza' && !item.preview_geojson;
function mauzaTileUrl(item) {
  const env = `color:${item.style?.color || '#2563eb'};opacity:${item.style?.fill_opacity ?? 0.3}`;
  return `${window.location.origin}/geoserver/gis_lab/wms?service=WMS&version=1.1.1&request=GetMap&layers=gis_lab:mauza&styles=&format=image/png&transparent=true&srs=EPSG:3857&width=256&height=256&env=${encodeURIComponent(env)}&bbox={bbox-epsg-3857}`;
}
function addLayer(map, item, verificationStatus) {
  const source = sourceId(item.id);
  const color = boundaryColor(item, verificationStatus);
  const layerOpacity = item.style?.layer_opacity ?? 1;
  const filter = verificationFilter(item, verificationStatus);
  const filterOption = filter ? { filter } : {};
  if (item.geometry_type === 'Raster') {
    map.addSource(source,{type:'raster',tileSize:256,tiles:[`${window.location.origin}/api/layers/${item.id}/tile/?v=${item.version}&bbox={bbox-epsg-3857}`], ...(item.bbox?{bounds:item.bbox}:{})});
    map.addLayer({id:`raster-${item.id}`,type:'raster',source,paint:{'raster-opacity':(item.style?.raster_opacity??1)*layerOpacity}});
    return;
  }
  if (usesWms(item)) {
    map.addSource(source, { type: 'raster', tileSize: 256, tiles: [mauzaTileUrl(item)] });
    map.addLayer({ id: `raster-${item.id}`, type: 'raster', source, paint: { 'raster-opacity': layerOpacity } });
    return;
  }
    map.addLayer({ id: `raster-${item.id}`, type: 'raster', source, paint: { 'raster-opacity': 0.6 } });
    
  map.addSource(source, { type: 'geojson', data: item.preview_geojson || { type: 'FeatureCollection', features: [] } });
  if (item.geometry_type === 'Polygon') {
    map.addLayer({
      id: `fill-${item.id}`, type: 'fill', source,
      paint: {
        'fill-color': color,
        'fill-opacity': (item.style?.fill_opacity ?? 0.3) * layerOpacity,
      },
      ...filterOption,
    });
    map.addLayer({
      id: `outline-${item.id}`, type: 'line', source,
      paint: {
        'line-color': color,
        'line-width': item.style?.line_width ?? 3,
        'line-opacity': layerOpacity,
      },
      ...filterOption,
    });
  } else if (item.geometry_type === 'Line') {
    map.addLayer({
      id: `line-${item.id}`, type: 'line', source,
      paint: {
        'line-color': color,
        'line-width': item.style?.line_width ?? 3,
        'line-opacity': layerOpacity,
      },
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      ...filterOption,
    });
  } else {
    map.addLayer({
      id: `point-${item.id}`, type: 'circle', source,
      paint: {
        'circle-color': color, 'circle-radius': item.style?.point_radius ?? 6,
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5,
        'circle-opacity': layerOpacity,
        'circle-stroke-opacity': layerOpacity,
      },
      ...filterOption,
    });
  }
  if (item.show_labels && item.label_field) {
    map.addLayer({
      id: `label-${item.id}`, type: 'symbol', source, minzoom: item.label_min_zoom ?? 10,
      layout: {
        'text-field': ['to-string', ['coalesce', ['get', item.label_field], '']],
        'text-font': ['Noto Sans Regular'],
        'text-size': item.label_size ?? 12,
        'text-anchor': item.geometry_type === 'Point' ? 'top' : 'center',
        'text-offset': item.geometry_type === 'Point' ? [0, 0.9] : [0, 0],
        'symbol-placement': item.geometry_type === 'Line' ? 'line' : 'point',
        'text-allow-overlap': item.label_allow_overlap ?? false,
        'text-ignore-placement': item.label_allow_overlap ?? false,
      },
      paint: {
        'text-color': '#111827',
        'text-halo-color': '#ffffff',
        'text-halo-width': 1.35,
      },
      ...filterOption,
    });
  }
}

function snapToVisiblePolygonVertex(map, event, drawLayerIds) {
  const polygonLayers = drawLayerIds.filter(id =>
    map.getLayer(id) && (id.startsWith('fill-') || id.startsWith('outline-'))
  );
  if (!polygonLayers.length) return event.lngLat.toArray();
  const radius = 12;
  const point = event.point;
  const features = map.queryRenderedFeatures([
    [point.x - radius, point.y - radius],
    [point.x + radius, point.y + radius],
  ], { layers: polygonLayers });
  let nearest = event.lngLat.toArray();
  let nearestDistance = radius * radius;
  const collect = (coordinates, output) => {
    if (!Array.isArray(coordinates)) return;
    if (coordinates.length >= 2 && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
      output.push(coordinates);
      return;
    }
    coordinates.forEach(child => collect(child, output));
  };
  for (const feature of features) {
    const vertices = [];
    collect(feature.geometry?.coordinates, vertices);
    for (const vertex of vertices) {
      const screenPoint = map.project(vertex);
      const distance = (screenPoint.x - point.x) ** 2 + (screenPoint.y - point.y) ** 2;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = vertex;
      }
    }
  }
  return nearest;
}

function openFeaturePopup(map, found, layer) {
  if (!layer?.show_popup) return null;
  const body = document.createElement('div');
  body.className = 'feature-popup';
  const title = document.createElement('h4');
  title.textContent = layer.name;
  body.appendChild(title);
  const properties = found.properties || {};
  for (const name of (layer.popup_fields || []).slice(0, 60)) {
    const value = properties[name];
    if (value === null || value === undefined || value === '') continue;
    const row = document.createElement('div');
    row.className = 'popup-row';
    const key = document.createElement('strong');
    key.textContent = name;
    const val = document.createElement('span');
    val.textContent = String(value);
    row.append(key, val);
    body.appendChild(row);
  }
  return new maplibregl.Popup({ maxWidth: '310px' })
    .setLngLat(found.geometry?.type === 'Point' ? found.geometry.coordinates : map.__popupLocation)
    .setDOMContent(body)
    .addTo(map);
}

export default function MapPanel({
  layers,
  selectedLayer,
  onOpenAttributes,
  zoomTarget,
  showEmptyNotice = true,
  showStatusBanner = true,
  showLandControls = false,
  verificationStatus = null,
  measurementTool = null,
  basemap = 'streets',
  drawAOIEnabled = false,
  aoiPoints = [],
  aoiComplete = false,
  onAOIPointsChange = () => {},
  onAOIComplete = () => {},
  onFeatureClick = null,
  featurePopupDismissSignal = 0,
  initialCenter = DEFAULT_CENTER,
  initialZoom = 10.7,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const drawIdsRef = useRef([]);
  const layersRef = useRef(layers);
  const onFeatureClickRef = useRef(onFeatureClick);
  const activePopupRef = useRef(null);
  const measurementToolRef = useRef(measurementTool);
  const measurementPointsRef = useRef([]);
  const drawAOIRef = useRef(drawAOIEnabled);
  const aoiPointsRef = useRef(aoiPoints);
  const onAOIPointsChangeRef = useRef(onAOIPointsChange);
  const onAOICompleteRef = useRef(onAOIComplete);
  const [ready, setReady] = useState(false);
  const [measurementPoints, setMeasurementPoints] = useState([]);
  const [measurementDialogOpen, setMeasurementDialogOpen] = useState(false);
  const [measurementResult, setMeasurementResult] = useState('');
  const [viewportVersion, setViewportVersion] = useState(0);
  const [warnings, setWarnings] = useState([]);
  const [rasterWarnings, setRasterWarnings] = useState([]);
  const [styleWarnings, setStyleWarnings] = useState([]);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  layersRef.current = layers;
  onFeatureClickRef.current = onFeatureClick;
  measurementToolRef.current = measurementTool;
  drawAOIRef.current = drawAOIEnabled;
  aoiPointsRef.current = aoiPoints;
  onAOIPointsChangeRef.current = onAOIPointsChange;
  onAOICompleteRef.current = onAOIComplete;
  const visibleLayers = layers.filter(item => item.is_visible);
  const visibleLayerKey = JSON.stringify(visibleLayers.map(item => [
    item.id,
    item.geometry_type,
    item.version,
    item.show_labels,
    item.label_field,
    item.label_min_zoom,
    item.label_allow_overlap,
    Boolean(item.preview_geojson),
  ]));
  const featureLayerKey = JSON.stringify(visibleLayers
    .filter(item => item.geometry_type !== 'Raster' && !item.preview_geojson)
    .map(item => [item.id, item.version, item.updated_at]));

  useEffect(() => {
    const map = new maplibregl.Map({
      container: containerRef.current, style: STYLE,
      center: initialCenter, zoom: initialZoom,
      attributionControl: true,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl(), 'top-right');
    if (showLandControls) {
      map.addControl(new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: false,
      }), 'top-right');
      map.addControl(new maplibregl.FullscreenControl(), 'top-right');
    }
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 140, unit: 'metric' }), 'bottom-left');
    map.on('load', () => setReady(true));
    map.on('moveend', () => setViewportVersion(value => value + 1));
    map.on('error', event => {
      const url = String(event.error?.url || '');
      const layer = layersRef.current.find(item => item.is_visible && item.geometry_type === 'Raster' &&
        (event.sourceId === sourceId(item.id) || url.includes(`/api/layers/${item.id}/tile/`)));
      if (!layer) return;
      setRasterWarnings(previous => previous.some(entry => entry.id === layer.id) ? previous : [
        ...previous, { id: layer.id, name: layer.name, filename: layer.source_filename, type: 'raster' },
      ]);
      setWarningsDismissed(false);
    });
    map.on('click', (evt) => {
      if (drawAOIRef.current) {
        const coordinate = snapToVisiblePolygonVertex(map, evt, drawIdsRef.current);
        const next = [...aoiPointsRef.current, coordinate];
        aoiPointsRef.current = next;
        onAOIPointsChangeRef.current(next);
        return;
      }
      const selectedMeasurementTool = measurementToolRef.current;
      if (selectedMeasurementTool) {
        const point = evt.lngLat.toArray();
        if (selectedMeasurementTool === 'coordinate') {
          measurementPointsRef.current = [point];
          setMeasurementPoints([point]);
          setMeasurementResult(`Latitude: ${point[1].toFixed(6)}°, Longitude: ${point[0].toFixed(6)}°`);
          return;
        }
        const next = [...measurementPointsRef.current, evt.lngLat.toArray()];
        measurementPointsRef.current = next;
        setMeasurementPoints(next);
        setMeasurementResult('');
        return;
      }
      const candidates = drawIdsRef.current.filter(id => map.getLayer(id) && !id.startsWith('label-') && !id.startsWith('raster-'));
      if (!candidates.length) return;
      const hits = map.queryRenderedFeatures(evt.point, { layers: candidates });
      if (hits.length === 0) return;
      if (onFeatureClickRef.current?.(hits, evt)) {
        activePopupRef.current?.remove();
        activePopupRef.current = null;
        return;
      }
      const hit = hits[0];
      const layerId = hit.layer.id.split('-').slice(1).join('-');
      const layer = layersRef.current.find(item => item.id === layerId);
      map.__popupLocation = evt.lngLat;
      activePopupRef.current?.remove();
      activePopupRef.current = openFeaturePopup(map, hit, layer);
    });
    map.on('dblclick', evt => {
      if (drawAOIRef.current) {
        evt.preventDefault();
        const current = aoiPointsRef.current;
        const coordinate = snapToVisiblePolygonVertex(map, evt, drawIdsRef.current);
        const next = [...current.slice(0, Math.max(0, current.length - 2)), coordinate];
        aoiPointsRef.current = next;
        onAOIPointsChangeRef.current(next);
        if (next.length >= 3) onAOICompleteRef.current();
        return;
      }
      const selectedMeasurementTool = measurementToolRef.current;
      if (!['distance', 'area', 'bearing'].includes(selectedMeasurementTool)) return;
      evt.preventDefault();
      const current = measurementPointsRef.current;
      const next = [...current.slice(0, Math.max(0, current.length - 2)), evt.lngLat.toArray()];
      measurementPointsRef.current = next;
      setMeasurementPoints(next);
      const minimumPoints = selectedMeasurementTool === 'area' ? 3 : 2;
      if (next.length >= minimumPoints) setMeasurementDialogOpen(true);
    });
    map.on('mousemove', evt => {
      if (drawAOIRef.current || measurementToolRef.current) {
        map.getCanvas().style.cursor = 'crosshair';
        return;
      }
      const candidateLayers = drawIdsRef.current.filter(id => map.getLayer(id) && !id.startsWith('label-') && !id.startsWith('raster-'));
      const hits = candidateLayers.length ? map.queryRenderedFeatures(evt.point, { layers: candidateLayers }) : [];
      map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [showLandControls, initialCenter, initialZoom]);

  useEffect(() => {
    measurementPointsRef.current = [];
    setMeasurementPoints([]);
    setMeasurementResult('');
    setMeasurementDialogOpen(false);
  }, [measurementTool]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const sourceId = 'distance-measurement-source';
    const features = [];
    const polygonCoordinates = measurementTool === 'area' && measurementPoints.length >= 3
      ? [...measurementPoints, measurementPoints[0]]
      : measurementPoints;
    if (measurementPoints.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { kind: 'line' },
        geometry: { type: 'LineString', coordinates: polygonCoordinates },
      });
    }
    if (measurementTool === 'area' && measurementPoints.length >= 3) {
      features.push({
        type: 'Feature',
        properties: { kind: 'polygon' },
        geometry: { type: 'Polygon', coordinates: [polygonCoordinates] },
      });
    }
    measurementPoints.forEach((coordinates, index) => features.push({
      type: 'Feature',
      properties: { kind: 'point', index },
      geometry: { type: 'Point', coordinates },
    }));
    const data = { type: 'FeatureCollection', features };
    const source = map.getSource(sourceId);
    if (source) {
      source.setData(data);
    } else {
      map.addSource(sourceId, { type: 'geojson', data });
      map.addLayer({
        id: 'distance-measurement-fill',
        type: 'fill',
        source: sourceId,
        filter: ['==', ['get', 'kind'], 'polygon'],
        paint: { 'fill-color': '#10b981', 'fill-opacity': 0.18 },
      });
      map.addLayer({
        id: 'distance-measurement-line',
        type: 'line',
        source: sourceId,
        filter: ['==', ['get', 'kind'], 'line'],
        paint: { 'line-color': '#10b981', 'line-width': 3, 'line-dasharray': [2, 1] },
      });
      map.addLayer({
        id: 'distance-measurement-points',
        type: 'circle',
        source: sourceId,
        filter: ['==', ['get', 'kind'], 'point'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#10b981',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      });
    }
  }, [measurementPoints, measurementTool, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const sourceId = 'draw-aoi-source';
    const ring = aoiComplete && aoiPoints.length >= 3 ? [...aoiPoints, aoiPoints[0]] : aoiPoints;
    const features = [];
    if (ring.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { kind: 'line' },
        geometry: { type: 'LineString', coordinates: ring },
      });
    }
    if (aoiComplete && aoiPoints.length >= 3) {
      features.push({
        type: 'Feature',
        properties: { kind: 'polygon' },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
    }
    aoiPoints.forEach((coordinates, index) => features.push({
      type: 'Feature',
      properties: { kind: 'point', index },
      geometry: { type: 'Point', coordinates },
    }));
    const data = { type: 'FeatureCollection', features };
    const source = map.getSource(sourceId);
    if (source) {
      source.setData(data);
    } else {
      map.addSource(sourceId, { type: 'geojson', data });
      map.addLayer({
        id: 'draw-aoi-fill', type: 'fill', source: sourceId,
        filter: ['==', ['get', 'kind'], 'polygon'],
        paint: { 'fill-color': '#9be37b', 'fill-opacity': 0.2 },
      });
      map.addLayer({
        id: 'draw-aoi-line', type: 'line', source: sourceId,
        filter: ['==', ['get', 'kind'], 'line'],
        paint: { 'line-color': '#9be37b', 'line-width': 3 },
      });
      map.addLayer({
        id: 'draw-aoi-vertices', type: 'circle', source: sourceId,
        filter: ['==', ['get', 'kind'], 'point'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#9be37b',
          'circle-stroke-color': '#06291f',
          'circle-stroke-width': 2,
        },
      });
    }
  }, [aoiComplete, aoiPoints, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const item of BASEMAPS) {
      const layerId = `basemap-${item.id}`;
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', item.id === basemap ? 'visible' : 'none');
      }
    }
  }, [basemap, ready]);

  useEffect(() => {
    if (!drawAOIEnabled || aoiPoints.length < 3) return undefined;
    const finishOnEnter = event => {
      if (event.key === 'Enter') onAOICompleteRef.current();
    };
    window.addEventListener('keydown', finishOnEnter);
    return () => window.removeEventListener('keydown', finishOnEnter);
  }, [aoiPoints.length, drawAOIEnabled]);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getCanvas()) {
      map.getCanvas().style.cursor = measurementTool || drawAOIEnabled ? 'crosshair' : '';
    }
  }, [drawAOIEnabled, measurementTool, ready]);

  useEffect(() => {
    activePopupRef.current?.remove();
    activePopupRef.current = null;
  }, [featurePopupDismissSignal]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const oldDrawIds = drawIdsRef.current;
    for (const id of [...oldDrawIds].reverse()) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    const sources = map.getStyle()?.sources || {};
    for (const id of Object.keys(sources)) {
      if (id.startsWith('data-') && map.getSource(id)) map.removeSource(id);
    }
    const newDrawIds = [];
    const styleErrors = [];
    for (const item of visibleLayers) {
      try {
        addLayer(map, item, verificationStatus);
        for (const id of drawIds(item.id)) if (map.getLayer(id)) newDrawIds.push(id);
      } catch (error) {
        styleErrors.push({ id: item.id, name: item.name, filename: item.source_filename, type: 'style' });
      }
    }
    setStyleWarnings(styleErrors);
    setRasterWarnings(previous => previous.filter(entry => visibleLayers.some(item => item.id === entry.id)));
    if (styleErrors.length) setWarningsDismissed(false);
    drawIdsRef.current = newDrawIds;
  }, [visibleLayerKey, ready, retryVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;

    for (const item of visibleLayers) {
      const source = map.getSource(sourceId(item.id));
      if (source && item.preview_geojson) {
        source.setData(item.preview_geojson);
      }

      const color = boundaryColor(item, verificationStatus);
      const layerOpacity = item.style?.layer_opacity ?? 1;
      const ids = drawIds(item.id);
      if (usesWms(item)) {
        map.getSource(sourceId(item.id))?.setTiles([mauzaTileUrl(item)]);
        if (map.getLayer(`raster-${item.id}`)) {
          map.setPaintProperty(`raster-${item.id}`, 'raster-opacity', layerOpacity);
        }
        continue;
      }
      if (item.geometry_type === 'Raster') {
        const rasterId = `raster-${item.id}`;
        if (map.getLayer(rasterId)) {
          map.setPaintProperty(
            rasterId,
            'raster-opacity',
            (item.style?.raster_opacity ?? 1) * layerOpacity
          );
        }
      } else if (item.geometry_type === 'Polygon') {
        const fillId = ids[0];
        const outlineId = ids[1];
        if (map.getLayer(fillId)) {
          map.setPaintProperty(fillId, 'fill-color', color);
          map.setPaintProperty(
            fillId,
            'fill-opacity',
            (item.style?.fill_opacity ?? 0.3) * layerOpacity
          );
        }
        if (map.getLayer(outlineId)) {
          map.setPaintProperty(outlineId, 'line-color', color);
          map.setPaintProperty(outlineId, 'line-width', item.style?.line_width ?? 3);
          map.setPaintProperty(outlineId, 'line-opacity', layerOpacity);
        }
      } else if (item.geometry_type === 'Line') {
        const lineId = ids[2];
        if (map.getLayer(lineId)) {
          map.setPaintProperty(lineId, 'line-color', color);
          map.setPaintProperty(lineId, 'line-width', item.style?.line_width ?? 3);
          map.setPaintProperty(lineId, 'line-opacity', layerOpacity);
        }
      } else {
        const pointId = ids[3];
        if (map.getLayer(pointId)) {
          map.setPaintProperty(pointId, 'circle-color', color);
          map.setPaintProperty(pointId, 'circle-radius', item.style?.point_radius ?? 6);
          map.setPaintProperty(pointId, 'circle-opacity', layerOpacity);
          map.setPaintProperty(pointId, 'circle-stroke-opacity', layerOpacity);
        }
      }

      const labelId = ids[4];
      if (map.getLayer(labelId)) {
        map.setLayoutProperty(labelId, 'text-size', item.label_size ?? 12);
      }
    }
  }, [layers, ready, verificationStatus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;

    for (const item of layers.filter(entry => entry.is_visible)) {
      const filter = verificationFilter(item, verificationStatus);
      for (const id of drawIds(item.id)) {
        if (map.getLayer(id) && !id.startsWith('raster-')) {
          map.setFilter(id, filter);
        }
      }
    }
  }, [layers, ready, verificationStatus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return undefined;
    const visible = visibleLayers.filter(item => item.geometry_type !== 'Raster' && !item.preview_geojson && !usesWms(item));
    if (visible.length === 0) { setWarnings([]); return undefined; }
    const bounds = map.getBounds();
    const bbox = [
      Math.max(-180, bounds.getWest()), Math.max(-90, bounds.getSouth()),
      Math.min(180, bounds.getEast()), Math.min(90, bounds.getNorth()),
    ].map(n => n.toFixed(6)).join(',');
    const controller = new AbortController();
    Promise.all(visible.map(async item => {
      try {
        const isBoundary = /district|tehsil|mauza/i.test(item.name);
        if (showLandControls && !isBoundary && item.geometry_type === 'Polygon' && map.getZoom() < 14) {
          map.getSource(sourceId(item.id))?.setData({ type: 'FeatureCollection', features: [] });
          return null;
        }
        const geojson = await api.geojson(item.id, bbox, controller.signal);
        if (controller.signal.aborted) return null;
        const source = map.getSource(sourceId(item.id));
        if (source) source.setData(geojson);
        return geojson.meta?.truncated ? { id: item.id, name: item.name, filename: item.source_filename, type: 'partial', returned: geojson.meta.returned } : null;
      } catch (e) {
        if (e.name === 'AbortError') return null;
        const match = String(e.message || '').match(/(?:API |Request failed \()(\d{3})/);
        return { id: item.id, name: item.name, filename: item.source_filename, type: 'failed', status: match ? Number(match[1]) : null };
      }
    })).then(alerts => {
      if (!controller.signal.aborted) {
        const next = alerts.filter(Boolean);
        setWarnings(next);
        setWarningsDismissed(false);
      }
    });
    return () => controller.abort();
  }, [featureLayerKey, ready, viewportVersion, retryVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !zoomTarget?.bbox) return;
    const [west, south, east, north] = zoomTarget.bbox;
    if (west === east && south === north) {
      map.flyTo({ center: [west, south], zoom: 15, duration: 650 });
    } else {
      map.fitBounds([[west, south], [east, north]], {
        padding: zoomTarget.padding ?? 80,
        duration: zoomTarget.duration ?? 650,
        maxZoom: zoomTarget.maxZoom ?? 16,
      });
    }
  }, [zoomTarget, ready]);

  const allWarnings = [...warnings, ...rasterWarnings, ...styleWarnings];
  const retryLayers = () => {
    setRasterWarnings([]);
    const map = mapRef.current;
    for (const item of layersRef.current.filter(entry => entry.is_visible && entry.geometry_type === 'Raster')) {
      const source = map?.getSource(sourceId(item.id));
      if (typeof source?.setTiles === 'function') source.setTiles([`${window.location.origin}/api/layers/${item.id}/tile/?v=${item.version}&bbox={bbox-epsg-3857}`]);
    }
    setRetryVersion(value => value + 1);
  };

  return (
    <section className="map-shell">
      <div className="map-container" ref={containerRef} />
      {showStatusBanner && (
        <div className="map-top-banner">
          <div className="status-dot" />
          <span>Dynamic WFS / WMS · legacy PostGIS</span>
        </div>
      )}
      {allWarnings.length > 0 && !warningsDismissed && <div className="layer-alert" role="status" aria-live="polite">
        <div className="layer-alert-heading"><div><strong>Some layers need attention</strong>
          <p>{allWarnings.length} {allWarnings.length === 1 ? 'layer could' : 'layers could'} not be fully displayed.</p></div>
          <button type="button" className="layer-alert-close" aria-label="Dismiss layer warning" onClick={() => setWarningsDismissed(true)}>×</button>
        </div>
        <div className="layer-alert-list">{allWarnings.map(item => <div className="layer-alert-item" key={`${item.type}-${item.id}`}>
          <strong>{item.name}</strong>
          <span>{item.type === 'partial'
            ? `Only ${Number.isFinite(item.returned) ? item.returned.toLocaleString() : 'some'} matching features are displayed. Zoom in to see more.`
            : item.type === 'raster' ? 'Some map tiles for this raster layer could not be loaded.'
            : item.type === 'style' ? 'This layer could not be displayed because its map configuration failed.'
            : item.status >= 500 ? 'The layer data service returned a server error.'
            : item.status === 404 ? 'The layer data could not be found.'
            : item.status === 401 || item.status === 403 ? 'Access to the layer data was denied.'
            : 'The layer data could not be loaded.'}</span>
          {item.filename && <small>Source file: {item.filename}</small>}
        </div>)}</div>
        {allWarnings.some(item => item.type !== 'partial') && <p className="layer-alert-note">Ask the technical team to check the backend logs. The exact cause and code file are not available in this message.</p>}
        <button type="button" className="layer-alert-retry" onClick={retryLayers}>Retry layers</button>
      </div>}
      {showEmptyNotice && layers.length === 0 && (
        <div className="empty-map-notice">
          <div className="empty-map-icon">◈</div>
          <h3>Ready for your first dataset</h3>
          <p>Upload a vector ZIP or GeoTIFF to add a GIS layer.</p>
        </div>
      )}
      {selectedLayer && selectedLayer.show_attributes !== false && (
        <button className="floating-attributes" onClick={onOpenAttributes}>▤ &nbsp; View {selectedLayer.name} attributes</button>
      )}
      {measurementTool && !measurementDialogOpen && !measurementResult && (
        <div className="absolute bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-lg border border-emerald-700 bg-[#062d24]/95 px-3 py-2 text-xs font-medium text-white shadow-lg">
          {measurementTool === 'coordinate'
            ? 'Click the map to read coordinates.'
            : `Click to add ${measurementTool} points. Double-click to finish.`}
        </div>
      )}
      {measurementResult && measurementTool && (
        <div className="absolute bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-lg border border-emerald-700 bg-[#062d24]/95 px-4 py-2.5 text-sm text-white shadow-lg" role="status">
          <strong className="mr-2 text-emerald-300">{measurementTool === 'coordinate' ? 'Coordinates:' : `${measurementTool[0].toUpperCase()}${measurementTool.slice(1)}:`}</strong>{measurementResult}
          <button type="button" className="ml-4 text-emerald-200 underline decoration-emerald-500 underline-offset-2" onClick={() => setMeasurementResult('')}>
            Dismiss
          </button>
        </div>
      )}
      {measurementDialogOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]">
          <div className="w-full max-w-[480px] rounded-2xl border border-emerald-800 bg-[#0d1727] p-6 text-slate-100 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="measurement-completed-title">
            <h2 id="measurement-completed-title" className="text-lg font-bold uppercase tracking-wide text-emerald-400">Measurement completed</h2>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Would you like to calculate the final {measurementTool} or continue editing and add more vertices?
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-700" onClick={() => setMeasurementDialogOpen(false)}>Continue</button>
              <button
                type="button"
                className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
                onClick={() => {
                  const points = measurementPointsRef.current;
                  if (measurementTool === 'distance') {
                    const distance = points.slice(1).reduce((total, point, index) =>
                      total + maplibregl.LngLat.convert(points[index]).distanceTo(maplibregl.LngLat.convert(point)), 0);
                    setMeasurementResult(distance >= 1000
                      ? `${(distance / 1000).toFixed(2)} km`
                      : `${distance.toFixed(1)} m`);
                  } else if (measurementTool === 'area') {
                    const area = sphericalAreaSquareMeters(points);
                    setMeasurementResult(area >= 1000000
                      ? `${(area / 1000000).toFixed(3)} km²`
                      : `${area.toFixed(1)} m² (${(area / 10000).toFixed(2)} ha)`);
                  } else if (measurementTool === 'bearing') {
                    const bearing = initialBearingDegrees(points[0], points[points.length - 1]);
                    setMeasurementResult(`${bearing.toFixed(1)}°`);
                  }
                  setMeasurementDialogOpen(false);
                }}
              >Calculate</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
