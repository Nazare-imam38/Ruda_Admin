// Category styles are saved in the existing Layer.style JSON field.
// A category is a text representation of a source attribute value; "" means
// a missing/empty value. No geometry or attribute data is modified.
export const CATEGORY_PALETTE = [
  '#2563eb', '#e65b4b', '#149f76', '#a758cb', '#e49a28', '#2c91a9',
  '#c74d93', '#738b35', '#795dd1', '#cc6942', '#17888d', '#b39a19',
  '#885e44', '#d63e67', '#3c7f4d', '#9a6db0', '#496fb4', '#a37928',
  '#ed7f87', '#2a9fbd', '#8279cb', '#c26a95', '#6d994d', '#d88b52',
];

// Render modes are optional metadata: existing layers retain their original
// behavior until the user chooses a mode explicitly.
export function styleMode(layer) {
  if (layer?.geometry_type === 'Raster') return 'single';
  const explicit = layer?.style?.render_mode;
  if (['single', 'categorized', 'outline', 'none'].includes(explicit)) return explicit;
  return layer?.style?.categorized?.categories?.length ? 'categorized' : 'single';
}

// Data-only layers remain in the layer catalog and attribute table, but
// intentionally have no map symbol or clickable feature geometry.
export const isDrawable = layer => styleMode(layer) !== 'none';

export const isCategorizedStyle = layer =>
  styleMode(layer) === 'categorized' &&
  layer?.geometry_type !== 'Raster' &&
  typeof layer?.style?.categorized?.field === 'string' &&
  layer.style.categorized.field.length > 0 &&
  Array.isArray(layer.style.categorized.categories) &&
  layer.style.categorized.categories.length > 0 &&
  (!Array.isArray(layer.field_names) || layer.field_names.includes(layer.style.categorized.field));

export function layerColor(layer, fallback = '#2563eb') {
  return layer?.land_information?.boundary_color || layer?.style?.color || fallback;
}

export function colorExpression(layer, fallback = '#2563eb') {
  const color = layerColor(layer, fallback);
  if (!isCategorizedStyle(layer)) return color;
  const style = layer.style.categorized;
  const choices = style.categories.filter(entry =>
    typeof entry?.value === 'string' && /^#[a-fA-F0-9]{6}$/.test(entry?.color || '')
  );
  if (!choices.length) return color;
  // Normalize WFS/PostGIS number, boolean, null and string attributes to the
  // same text form used by the value discovery endpoint.
  const expression = ['match', ['to-string', ['coalesce', ['get', style.field], '']]];
  for (const entry of choices) expression.push(entry.value, entry.color);
  expression.push(/^#[a-fA-F0-9]{6}$/.test(style.default_color || '') ? style.default_color : color);
  return expression;
}

export function legendEntries(layer) {
  if (!isCategorizedStyle(layer)) return [];
  return layer.style.categorized.categories.map(item => ({
    value: item.value === '' ? '(No value)' : item.value,
    color: item.color,
  }));
}
