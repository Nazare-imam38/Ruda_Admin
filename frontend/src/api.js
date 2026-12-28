const ROOT = '/api';

async function request(path, options = {}) {
  const response = await fetch(`${ROOT}${path}`, options);
  let body;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const details = body?.error || body?.detail;
    if (details) {
      throw new Error(typeof details === 'string' ? details : JSON.stringify(details));
    }
    // A Vite proxy connection error can appear as HTTP 500 in the browser,
    // even when Django is healthy on a *different* port.
    if (response.status >= 500) {
      throw new Error(
        `API ${response.status} at ${path}. Check that VITE_PROXY_TARGET matches the running Django port; ` +
        'if it does, inspect the Django terminal for the underlying backend error.',
      );
    }
    throw new Error(`Request failed (${response.status})`);
  }
  return body;
}

export const api = {
  geoserverHealth: (options = {}) => request('/geoserver/health/', options),
  rollback: (id) => request(`/layers/${id}/rollback/`, { method: 'POST' }),
  health: (options = {}) => request('/health/', options),
  layers: () => request('/layers/'),
  preview: (data) => request('/layers/preview/', { method: 'POST', body: data }),
  upload: (data) => request('/layers/', { method: 'POST', body: data }),
  serverRasterFiles: params => request(`/server-rasters/files/?${new URLSearchParams(params).toString()}`),
  publishServerRaster: metadata => request('/server-rasters/publish/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metadata),
  }),
  registerGeoServerRaster: metadata => request('/server-rasters/register/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metadata),
  }),
  createRasterUpload: metadata => request('/raster-uploads/', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(metadata),
  }),
  rasterUploadStatus: id => request(`/raster-uploads/${id}/`),
  sendRasterChunk: (id, offset, slice, sha256, signal) => request(`/raster-uploads/${id}/chunk/`, {
    method: 'PUT', headers: {'Content-Type': 'application/octet-stream', 'Upload-Offset': String(offset), 'X-Chunk-SHA256': sha256},
    body: slice, signal,
  }),
  finishRasterUpload: id => request(`/raster-uploads/${id}/finish/`, {method:'POST'}),
  inspectRasterUpload: id => request(`/raster-uploads/${id}/inspect/`, {method:'POST'}),
  approveRasterUpload: (id, optimize=false) => request(`/raster-uploads/${id}/approve/`, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({optimize}),
  }),
  cancelRasterUpload: id => request(`/raster-uploads/${id}/`, {method:'DELETE'}),
  update: (id, patch) => request(`/layers/${id}/`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  }),
  replace: (id, data) => request(`/layers/${id}/replace/`, { method: 'POST', body: data }),
  remove: (id) => request(`/layers/${id}/`, { method: 'DELETE' }),
  geojson: (id, bbox, signal) => request(`/layers/${id}/features/?bbox=${encodeURIComponent(bbox)}`, { signal }),
  attributes: (id, page, pageSize = 25) => request(`/layers/${id}/attributes/?page=${page}&page_size=${pageSize}`),

  updateFeature: (layerId, featureId, patch) =>
    request(`/layers/${layerId}/features/${featureId}/update/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  deleteFeature: (layerId, featureId) =>
    request(`/layers/${layerId}/features/${featureId}/delete/`, {
      method: 'DELETE',
    }),
};


