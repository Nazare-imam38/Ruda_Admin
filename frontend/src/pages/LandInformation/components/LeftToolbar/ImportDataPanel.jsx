import { useRef, useState } from 'react';
import { LoaderCircle, Upload } from 'lucide-react';
import { api } from '../../../../api';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const FORMAT_LABEL = 'GeoJSON · KML · KMZ · Shapefile (ZIP) — max 10 MB';

function localName(element) {
  return element.localName || element.nodeName.split(':').pop();
}

function descendants(element, name) {
  return Array.from(element.getElementsByTagName('*')).filter(child => localName(child) === name);
}

function parseCoordinates(text) {
  return text.trim().split(/\s+/).map(token => token.split(',').slice(0, 2).map(Number))
    .filter(pair => pair.length === 2 && pair.every(Number.isFinite));
}

function parseKmlGeometry(node) {
  const kind = localName(node);
  if (kind === 'MultiGeometry') return Array.from(node.children).flatMap(parseKmlGeometry);
  if (kind === 'Point' || kind === 'LineString') {
    const coordinateNode = descendants(node, 'coordinates')[0];
    const coordinates = coordinateNode ? parseCoordinates(coordinateNode.textContent) : [];
    if (!coordinates.length) return [];
    return [{ type: kind, coordinates: kind === 'Point' ? coordinates[0] : coordinates }];
  }
  if (kind === 'Polygon') {
    const rings = descendants(node, 'LinearRing').map(ring => {
      const coordinateNode = descendants(ring, 'coordinates')[0];
      return coordinateNode ? parseCoordinates(coordinateNode.textContent) : [];
    }).filter(ring => ring.length >= 4);
    return rings.length ? [{ type: 'Polygon', coordinates: rings }] : [];
  }
  return [];
}

function kmlToGeoJSON(text) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('The KML file is not valid XML.');
  const features = Array.from(xml.getElementsByTagName('*'))
    .filter(element => localName(element) === 'Placemark')
    .flatMap(placemark => {
      const geometries = Array.from(placemark.children).flatMap(parseKmlGeometry);
      const properties = {};
      for (const propertyName of ['name', 'description']) {
        const value = descendants(placemark, propertyName)[0]?.textContent?.trim();
        if (value) properties[propertyName] = value;
      }
      return geometries.map(geometry => ({ type: 'Feature', properties, geometry }));
    });
  if (!features.length) throw new Error('No supported Point, LineString, or Polygon features were found.');
  return { type: 'FeatureCollection', features };
}

async function kmlFromKmz(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let endRecord = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { endRecord = offset; break; }
  }
  if (endRecord < 0) throw new Error('The KMZ archive could not be read.');
  const entryCount = view.getUint16(endRecord + 10, true);
  let entryOffset = view.getUint32(endRecord + 16, true);
  const decoder = new TextDecoder();
  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(entryOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(entryOffset + 10, true);
    const compressedSize = view.getUint32(entryOffset + 20, true);
    const nameLength = view.getUint16(entryOffset + 28, true);
    const extraLength = view.getUint16(entryOffset + 30, true);
    const commentLength = view.getUint16(entryOffset + 32, true);
    const localOffset = view.getUint32(entryOffset + 42, true);
    const name = decoder.decode(bytes.slice(entryOffset + 46, entryOffset + 46 + nameLength));
    entryOffset += 46 + nameLength + extraLength + commentLength;
    if (!name.toLowerCase().endsWith('.kml')) continue;
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.slice(dataOffset, dataOffset + compressedSize);
    if (method === 0) return decoder.decode(compressed);
    if (method === 8 && typeof DecompressionStream !== 'undefined') {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return decoder.decode(await new Response(stream).arrayBuffer());
    }
    throw new Error('This KMZ compression method is not supported by this browser.');
  }
  throw new Error('The KMZ archive does not contain a KML file.');
}

function normalizeGeoJSON(value) {
  const geojson = value?.type === 'FeatureCollection'
    ? value
    : value?.type === 'Feature'
      ? { type: 'FeatureCollection', features: [value] }
      : value?.type && value?.coordinates
        ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: value }] }
        : null;
  if (!geojson?.features?.length || geojson.features.some(feature => !feature?.geometry?.type)) {
    throw new Error('The GeoJSON file must contain at least one feature with geometry.');
  }
  return geojson;
}

function inferGeometryType(geojson) {
  const type = geojson.features.find(feature => feature.geometry)?.geometry.type || '';
  return type.includes('Polygon') ? 'Polygon'
    : type.includes('Line') ? 'Line'
      : 'Point';
}

function localLayer(name, geojson) {
  return {
    id: `local-${crypto.randomUUID()}`,
    name,
    group: 'Imported Data',
    geometry_type: inferGeometryType(geojson),
    preview_geojson: geojson,
    is_visible: true,
    version: 1,
    show_labels: false,
    style: { color: '#23a65b', line_width: 3, fill_opacity: 0.3, point_radius: 6, layer_opacity: 1 },
  };
}

export default function ImportDataPanel({ onImported }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function importFile(file) {
    setMessage('');
    setError('');
    if (!file) return;
    if (file.size > MAX_FILE_SIZE) {
      setError('Choose a file up to 10 MB.');
      return;
    }
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (!['geojson', 'json', 'kml', 'kmz', 'zip'].includes(extension)) {
      setError('Choose a GeoJSON, KML, KMZ, or Shapefile ZIP file.');
      return;
    }
    setBusy(true);
    try {
      const layerName = file.name.replace(/\.[^.]+$/, '').replaceAll('_', ' ').trim() || 'Imported Data';
      let layer;
      if (extension === 'zip') {
        const form = new FormData();
        form.append('file', file);
        form.append('name', layerName);
        form.append('group', 'Imported Data');
        form.append('configuration', JSON.stringify({
          style: { color: '#23a65b', line_width: 3, fill_opacity: 0.3, point_radius: 6, layer_opacity: 1 },
          is_visible: true,
        }));
        layer = { ...await api.upload(form), is_visible: true };
      } else {
        const geojson = extension === 'kml'
          ? kmlToGeoJSON(await file.text())
          : extension === 'kmz'
            ? kmlToGeoJSON(await kmlFromKmz(file))
            : normalizeGeoJSON(JSON.parse(await file.text()));
        layer = localLayer(layerName, geojson);
      }
      await onImported(layer);
      setMessage(`${layer.name} added to the map.`);
    } catch (importError) {
      setError(importError.message || 'The file could not be imported.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="p-3">
      <label
        className="relative flex min-h-[160px] cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-600 bg-[#06291f] px-4 py-5 text-center hover:border-emerald-500"
        onDragOver={event => event.preventDefault()}
        onDrop={event => {
          event.preventDefault();
          importFile(event.dataTransfer.files?.[0]);
        }}
      >
        <Upload size={27} className="text-slate-400" />
        <span className="text-sm text-slate-200">Drag &amp; drop a file or <span className="text-emerald-400 underline">browse</span></span>
        <span className="text-xs text-slate-500">{FORMAT_LABEL}</span>
        <input
          ref={inputRef}
          type="file"
          accept=".geojson,.json,.kml,.kmz,.zip"
          disabled={busy}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          aria-label="Choose a map data file"
          onChange={event => importFile(event.target.files?.[0])}
        />
        {busy && <span className="absolute bottom-2 right-2 text-emerald-300"><LoaderCircle size={17} className="animate-spin" /></span>}
      </label>
      {message && <p className="mt-2 text-xs text-[#9be37b]" role="status">{message}</p>}
      {error && <p className="mt-2 text-xs text-red-300" role="alert">{error}</p>}
    </div>
  );
}
