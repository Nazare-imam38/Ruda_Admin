import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Crosshair, Eye, EyeOff, Settings2, Table2, Layers3 } from 'lucide-react';
import { styleMode } from '../../symbology';

const displayCount = value => (Number.isFinite(Number(value)) ? Number(value).toLocaleString() : '0');

function DatasetRow({ layer, selected, onSelect, onToggle, onZoom, onSettings, onAttributes, busy }) {
  const [showActions, setShowActions] = useState(false);
  const color = layer.land_information?.boundary_color || layer.style?.color || '#2d88bc';
  const mode = styleMode(layer);
  return (
    <div className={`mv-catalog-row ${selected ? 'selected' : ''}`}>
      <div className="mv-catalog-main">
        <button type="button" className="mv-visibility" title={layer.is_visible ? 'Hide layer' : 'Show layer'}
          aria-label={`${layer.is_visible ? 'Hide' : 'Show'} ${layer.name}`} disabled={busy}
          onClick={() => onToggle(layer)}>{layer.is_visible ? <Eye size={17} /> : <EyeOff size={17} />}</button>
        <span className="mv-symbol" title={mode === 'none' ? 'Data only — not drawn' : mode === 'outline' ? 'Outline only' : 'Layer symbol'}
          style={{ backgroundColor: ['outline', 'none'].includes(mode) ? 'transparent' : color,
            border: mode === 'outline' ? `2px solid ${color}` : mode === 'none' ? '1px dashed #94a3b8' : undefined }} aria-hidden="true" />
        <button type="button" className="mv-catalog-select" onClick={() => { onSelect(layer.id); setShowActions(true); }}>
          <strong title={layer.name}>{layer.name}</strong>
          <small>{layer.geometry_type === 'Raster' ? 'WMS raster' : `${displayCount(layer.feature_count)} features · ${layer.publication?.kind?.toUpperCase() || 'PostGIS'}`}
            {mode === 'none' ? ' · Data only' : mode === 'outline' ? ' · Outline only' : ''}</small>
        </button>
        <button type="button" className="mv-row-expand" onClick={() => setShowActions(previous => !previous)}
          aria-label={`Options for ${layer.name}`} aria-expanded={showActions}>
          {showActions ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
      </div>
      {showActions && <div className="mv-row-actions">
        <button type="button" onClick={() => onZoom(layer)} disabled={!layer.bbox}><Crosshair size={13} /> Zoom</button>
        {layer.geometry_type !== 'Raster' && layer.show_attributes !== false &&
          <button type="button" onClick={() => onAttributes(layer.id)}><Table2 size={13} /> Table</button>}
        <button type="button" onClick={() => onSettings(layer.id)}><Settings2 size={13} /> Configure</button>
      </div>}
    </div>
  );
}

export default function MetaverseCatalog({
  layers, search, selectedId, savingId, onSelect, onToggle, onZoom, onSettings, onAttributes,
}) {
  const [collapsed, setCollapsed] = useState({});
  const groups = useMemo(() => {
    const value = new Map();
    for (const layer of layers) {
      if (search && !String(layer.name).toLowerCase().includes(search.toLowerCase())) continue;
      const group = String(layer.group || 'Uploaded Layers');
      if (!value.has(group)) value.set(group, []);
      value.get(group).push(layer);
    }
    return [...value.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [layers, search]);

  if (groups.length === 0) return (
    <div className="mv-empty-panel"><Layers3 size={30} /><strong>No matching datasets</strong>
      <p>Upload a shapefile in Dataset Manager, or change the project/group filters.</p></div>
  );

  return <div className="mv-groups">
    {groups.map(([name, items]) => <section className="mv-group" key={name}>
      <button type="button" className="mv-group-heading" onClick={() => setCollapsed(previous => ({ ...previous, [name]: !previous[name] }))}
        aria-expanded={!collapsed[name]}>
        {collapsed[name] ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        <span>{name}</span><em>{items.length}</em>
      </button>
      {!collapsed[name] && items.map(layer => <DatasetRow key={layer.id} layer={layer}
        selected={String(layer.id) === String(selectedId)} busy={savingId === layer.id}
        onSelect={onSelect} onToggle={onToggle} onZoom={onZoom}
        onSettings={onSettings} onAttributes={onAttributes} />)}
    </section>)}
  </div>;
}
