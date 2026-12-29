export function administrativeLevel(layer) {
  const name = `${layer.name} ${layer.table_name || ''} ${layer.land_information?.display_name || ''}`;
  return ['District', 'Tehsil', 'Mauza', 'Khasra'].find(level =>
    level === 'Khasra'
      ? /khasra|kharsa/i.test(name)
      : new RegExp(level, 'i').test(name)
  );
}

export function rudaTableName(layer) {
  const identifiers = [
    layer.table_name,
    layer.name,
    layer.land_information?.display_name,
  ]
    .filter(Boolean)
    .map(value => String(value).toLowerCase().replace(/[\s-]+/g, '_'));

  for (const value of identifiers) {
    const match = value.match(/(?:^|_)(ruda_(?:mauza|khasra|kharsa))(?:_|$)/);
    if (match) return match[1];
  }
  return '';
}

export function matchesVerificationStatus(layer, status) {
  const selectedStatuses = Array.isArray(status) ? status : [status];
  const level = administrativeLevel(layer);
  if (level !== 'Mauza' && level !== 'Khasra') return true;

  const isRudaLayer = Boolean(rudaTableName(layer));
  return selectedStatuses.includes(isRudaLayer ? 'unverified' : 'verified');
}
