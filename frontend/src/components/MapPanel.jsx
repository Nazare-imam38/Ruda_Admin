import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './layer-warnings.css';
import { api } from '../api';

const STYLE = {
  version: 8,
  name: 'OpenStreetMap',
  glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
  sources: {
    osm: {
      type: 'raster', tileSize: 256,
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      attribution: '&copy; OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm-base', type: 'raster', source: 'osm' }],
};
const DEFAULT_CENTER = [74.32, 31.52];

const sourceId = (id) => `data-${id}`;
const drawIds = (id) => [`fill-${id}`, `outline-${id}`, `line-${id}`, `point-${id}`, `label-${id}`, `raster-${id}`];

function verificationFilter(item, status) {
  const config = item.land_information || {};
  const included = config.show_in_administrative_boundary ??
    /district|tehsil|mauza|khasra|possession|awarded|boundary|cadastral/i.test(item.name);
  const value = status === 'verified'
    ? config.verified_value
    : config.unverified_value;

  if (!included || !status || !config.verification_field || value === undefined || value === '') {
    return null;
  }

  return [
    '==',
    ['to-string', ['get', config.verification_field]],
    String(value),
  ];
}

function boundaryColor(item) {
  return item.land_information?.boundary_color ||
    (/district/i.test(item.name)
      ? '#d99000'
      : /tehsil/i.test(item.name)
        ? '#1d4ed8'
        : item.style?.color || '#2563eb');
}

function addLayer(map, item, verificationStatus) {
  const source = sourceId(item.id);
  const color = boundaryColor(item);
  const layerOpacity = item.style?.layer_opacity ?? 1;
  const filter = verificationFilter(item, verificationStatus);
  const filterOption = filter ? { filter } : {};
  if (item.geometry_type === 'Raster') {
    map.addSource(source,{type:'raster',tileSize:256,tiles:[`${window.location.origin}/api/layers/${item.id}/tile/?v=${item.version}&bbox={bbox-epsg-3857}`], ...(item.bbox?{bounds:item.bbox}:{})});
    map.addLayer({id:`raster-${item.id}`,type:'raster',source,paint:{'raster-opacity':(item.style?.raster_opacity??1)*layerOpacity}});
    return;
  }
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
        'text-color': '#182638',
        'text-halo-color': '#ffffff',
        'text-halo-width': 1.8,
      },
      ...filterOption,
    });
  }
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
  const [ready, setReady] = useState(false);
  const [viewportVersion, setViewportVersion] = useState(0);
  const [warnings, setWarnings] = useState([]);
  const [rasterWarnings, setRasterWarnings] = useState([]);
  const [styleWarnings, setStyleWarnings] = useState([]);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  layersRef.current = layers;
  onFeatureClickRef.current = onFeatureClick;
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
    map.on('mousemove', evt => {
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

      const color = boundaryColor(item);
      const layerOpacity = item.style?.layer_opacity ?? 1;
      const ids = drawIds(item.id);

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
  }, [layers, ready]);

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
    const visible = visibleLayers.filter(item => item.geometry_type !== 'Raster' && !item.preview_geojson);
    if (visible.length === 0) { setWarnings([]); return undefined; }
    const bounds = map.getBounds();
    const bbox = [
      Math.max(-180, bounds.getWest()), Math.max(-90, bounds.getSouth()),
      Math.min(180, bounds.getEast()), Math.min(90, bounds.getNorth()),
    ].map(n => n.toFixed(6)).join(',');
    const controller = new AbortController();
    Promise.all(visible.map(async item => {
      try {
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
    </section>
  );
}
