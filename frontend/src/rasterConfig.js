// Shared catalog labels, not hardcoded project-to-URL mappings.
export const RASTER_TYPES = Object.freeze({
  dsm: { label: 'DSM — Digital Surface Model', group: 'Topographic Plan' },
  dtm: { label: 'DTM — Digital Terrain Model', group: 'Topographic Plan' },
  drone: { label: 'Drone Imagery', group: 'Drone Imagery' },
  ortho: { label: 'Orthomosaic / Orthophoto', group: 'Drone Imagery' },
  other: { label: 'Other Raster', group: 'Raster Data' },
});
export const rasterGroup = value => RASTER_TYPES[value]?.group ?? RASTER_TYPES.other.group;
export const rasterLabel = value => RASTER_TYPES[value]?.label ?? RASTER_TYPES.other.label;
export const inferRasterType = filename => {
  const text = String(filename ?? '').toLowerCase();
  if (/(^|[^a-z])dsm([^a-z]|$)/i.test(text)) return 'dsm';
  if (/(^|[^a-z])dtm([^a-z]|$)/i.test(text)) return 'dtm';
  if (/ortho|orthophoto|orthomosaic/i.test(text)) return 'ortho';
  if (/drone|survey|uav/i.test(text)) return 'drone';
  return 'other';
};
export const rasterInfo = layer => layer?.publication?.raster_storage || null;
export const layerProjectName = layer => rasterInfo(layer)?.project_name || null;
