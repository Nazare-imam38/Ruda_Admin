// Offline contract smoke test for the existing generic Automation API helper.
// No Django server, GeoServer credentials, or live connections are required.
import assert from 'node:assert/strict';

const layer = {
  id: '0c97114c-338e-43f3-a2cd-25441ea11a84', name: 'Masterplan',
  group: 'MASTERPLAN', project_id: 45, geometry_type: 'Polygon', is_visible: true,
  bbox: [74.1, 31.4, 74.5, 31.7], feature_count: 1,
  publication: { kind: 'wfs' },
  field_names: ['name', 'plot_no'],
};
const featureCollection = { type: 'FeatureCollection', features: [
  { type: 'Feature', geometry: { type: 'Point', coordinates: [74.2, 31.5] }, properties: { name: 'Plot A', plot_no: 4 } },
], meta: { returned: 1, truncated: false } };
const calls = [];

globalThis.fetch = async (url, options = {}) => {
  const target = String(url);
  calls.push({ target, method: options.method || 'GET' });
  if (target === '/api/layers/' && !options.method) return Response.json([layer]);
  if (target.includes('/features/?bbox=')) return Response.json(featureCollection);
  if (target.includes('/attributes/')) return Response.json({ fields: ['name'], rows: [{ name: 'Plot A' }], count: 1 });
  if (target.endsWith(`/layers/${layer.id}/`) && options.method === 'PATCH') {
    return Response.json({ ...layer, ...JSON.parse(options.body) });
  }
  return Response.json({ error: `Unexpected call to ${target}` }, { status: 500 });
};

const { api } = await import('../src/api.js');
const list = await api.layers();
assert.equal(list.length, 1);
assert.equal(list[0].group, 'MASTERPLAN');
assert.equal(list[0].project_id, 45);
assert.equal((await api.geojson(layer.id, '74.1,31.4,74.5,31.7')).features.length, 1);
assert.deepEqual((await api.attributes(layer.id, 1)).fields, ['name']);
assert.equal((await api.update(layer.id, { is_visible: false })).is_visible, false);
assert(calls.every(({ target }) => target.startsWith('/api/layers/')), 'All catalog/data calls stay under the generic layer API');
console.log('PASS: catalog, grouped/project metadata, geographic vector request, attributes, visibility PATCH');
