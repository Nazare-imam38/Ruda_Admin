import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowLeft, ChevronDown, CheckCircle2, Crosshair, Database, Filter,
  Globe2, Info, Layers3, Map as MapIcon, RefreshCw, Search, Settings2, Table2,
  UploadCloud, X, Eye, EyeOff, MapPinned,
} from 'lucide-react';
import { api } from '../../api';
import LayerSettings from '../../components/LayerSettings';
import AttributeTable from '../../components/vector/AttributeTable';
import MetaverseCatalog from './MetaverseCatalog';
import MetaverseMap, { BASEMAPS, safeBounds } from './MetaverseMap';
import './metaverse.css';
import { legendEntries, layerColor, styleMode } from '../../symbology';

const initialFocusedId = new URLSearchParams(window.location.search).get('layer');
const readable = (value) => value === null || value === undefined || value === ''
  ? 'N/A' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const escapeValue = value => String(value ?? '').trim();

function ToolButton({ label, active, onClick, children }) {
  return <button className={`mv-tool ${active ? 'active' : ''}`} type="button"
    title={label} aria-label={label} aria-pressed={active} onClick={onClick}>{children}</button>;
}

function MapFeaturePanel({ feature, layer, onClose, onAttributes, onZoom }) {
  if (!feature || !layer) return null;
  const allowed = Array.isArray(layer.popup_fields) ? layer.popup_fields : [];
  const fields = layer.show_popup ? allowed.filter(key => Object.prototype.hasOwnProperty.call(feature.properties, key)) : [];
  return <aside className="mv-feature-panel" aria-label="Selected GIS feature">
    <div className="mv-feature-header"><strong>{layer.name}</strong>
      <button type="button" aria-label="Close selected feature" onClick={onClose}><X size={17}/></button></div>
    <div className="mv-feature-body">
      <p className="mv-caption">Selected map feature {feature.featureId != null ? `· ${feature.featureId}` : ''}</p>
      {!layer.show_popup ? <p className="mv-muted">Feature popups are disabled for this dataset.</p>
        : fields.length === 0 ? <p className="mv-muted">No popup fields configured. Select fields from Configure.</p>
          : <dl className="mv-property-list">{fields.slice(0, 60).map(key => <div key={key}>
            <dt>{key}</dt><dd>{readable(feature.properties[key])}</dd>
          </div>)}</dl>}
    </div>
    <div className="mv-feature-actions">
      {layer.show_attributes !== false && <button type="button" onClick={() => onAttributes(layer.id)}><Table2 size={15}/> Attributes</button>}
      <button type="button" onClick={() => onZoom(layer)}><Crosshair size={15}/> Entire layer</button>
    </div>
  </aside>;
}

function GroupFilter({ value, onChange, options, label, ariaLabel }) {
  return <label className="mv-select-label"><span>{label}</span>
    <span className="mv-select-wrap"><select aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select><ChevronDown size={14}/></span>
  </label>;
}

export default function MetaverseDashboard() {
  const [layers, setLayers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [warning, setWarning] = useState('');
  const [activeTool, setActiveTool] = useState('layers');
  const [basemap, setBasemap] = useState('streets');
  const [projectId, setProjectId] = useState('all');
  const [group, setGroup] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(initialFocusedId);
  const [settingsId, setSettingsId] = useState(null);
  const [attributeId, setAttributeId] = useState(null);
  const [feature, setFeature] = useState(null);
  const [focus, setFocus] = useState(null);
  const [filterDraft, setFilterDraft] = useState({ layerId: '', field: '', value: '' });
  const [filterSpec, setFilterSpec] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [started, setStarted] = useState(false);

  const notify = useCallback((message, type = 'success') => setNotice({ message, type }), []);
  const refresh = useCallback(async () => {
    try {
      const data = await api.layers();
      if (!Array.isArray(data)) throw new Error('The backend did not return a layer list.');
      setLayers(data);
      setError('');
      return data;
    } catch (e) {
      setError(e.message);
      throw e;
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    let active = true;
    api.layers().then(async data => {
      if (!active) return;
      if (!Array.isArray(data)) throw new Error('Invalid layer catalog response.');
      let result = data;
      if (initialFocusedId) {
        const target = result.find(layer => String(layer.id) === String(initialFocusedId));
        if (target && !target.is_visible) {
          try {
            const enabled = await api.update(target.id, { is_visible: true });
            result = result.map(item => item.id === target.id ? enabled : item);
          } catch (e) { if (active) notify(`Could not show requested layer: ${e.message}`, 'error'); }
        }
        if (active && target && safeBounds(target.bbox)) setFocus({ bbox: target.bbox, token: 1 });
      }
      if (active) {
        // An unlinked visit should also start at the most recently published
        // visible dataset, not an arbitrary city when the data is elsewhere.
        if (!initialFocusedId) {
          const first = result.find(item => item.is_visible && safeBounds(item.bbox));
          if (first) { setSelectedId(first.id); setFocus({ bbox: first.bbox, token: 1 }); }
        }
        setLayers(result);
        setStarted(true);
      }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [notify]);

  const projectOptions = useMemo(() => {
    const names = new Map();
    layers.forEach(layer => {
      if (layer.project_id == null) return;
      const id = String(layer.project_id);
      const projectName = layer.publication?.raster_storage?.project_name;
      if (!names.has(id) || projectName) names.set(id, projectName || '');
    });
    return [{ value: 'all', label: 'All Projects' }, ...[...names.entries()]
      .sort(([a],[b]) => Number(a)-Number(b))
      .map(([id, title]) => ({ value: id, label: title ? `${title} (Project ${id})` : `Project ${id}` }))];
  }, [layers]);
  const projectLayers = layers.filter(layer => projectId === 'all' || String(layer.project_id) === projectId);
  const groupOptions = useMemo(() => [{ value: 'all', label: 'All Layer Groups' },
    ...[...new Set(projectLayers.map(layer => layer.group || 'Uploaded Layers'))].sort().map(value => ({ value, label: value }))], [projectLayers]);
  const scopedLayers = projectLayers.filter(layer => group === 'all' || (layer.group || 'Uploaded Layers') === group);
  const visibleCount = scopedLayers.filter(layer => layer.is_visible).length;
  const selected = layers.find(layer => String(layer.id) === String(selectedId)) || null;
  const settingsLayer = layers.find(layer => String(layer.id) === String(settingsId)) || null;
  const attributeLayer = layers.find(layer => String(layer.id) === String(attributeId)) || null;
  const featureLayer = layers.find(layer => String(layer.id) === String(feature?.layerId)) || null;
  const filterLayer = scopedLayers.find(layer => String(layer.id) === String(filterDraft.layerId)) || null;

  const patchLayer = async (id, patch) => {
    setSavingId(id);
    try {
      const changed = await api.update(id, patch);
      setLayers(previous => previous.map(item => item.id === id ? changed : item));
      return changed;
    } catch (e) {
      notify(e.message, 'error');
      throw e;
    } finally { setSavingId(null); }
  };

  const toggleLayer = item => {
    if (item.is_visible && String(feature?.layerId) === String(item.id)) setFeature(null);
    return patchLayer(item.id, { is_visible: !item.is_visible }).catch(() => {});
  };
  const zoomLayer = item => {
    if (!safeBounds(item?.bbox)) return notify('This layer has no valid geographic bounds.', 'error');
    setFocus({ bbox: item.bbox, token: Date.now() });
    setSelectedId(item.id);
  };
  const saveFromSettings = async (id, patch, refreshOnly = false) => {
    if (!refreshOnly && patch) await api.update(id, patch);
    await refresh();
  };
  const deleteFromSettings = async id => {
    await api.remove(id);
    if (id === selectedId) setSelectedId(null);
    if (id === attributeId) setAttributeId(null);
    setSettingsId(null);
    await refresh();
  };
  const changeProject = value => {
    setProjectId(value); setGroup('all'); setFilterSpec(null); setFilterDraft({layerId:'',field:'',value:''}); setFeature(null);
  };
  const changeGroup = value => { setGroup(value); setFilterSpec(null); setFeature(null); };
  const updateFilter = event => {
    event.preventDefault();
    if (!filterLayer || !filterDraft.field || !escapeValue(filterDraft.value)) {
      setFilterSpec(null); return;
    }
    setFilterSpec({ ...filterDraft, value: escapeValue(filterDraft.value) });
  };
  const toolItems = [
    { key: 'layers', title: 'Layers', icon: Layers3 },
    { key: 'basemaps', title: 'Basemaps', icon: Globe2 },
    { key: 'filter', title: 'Filter visible features', icon: Filter },
    { key: 'legend', title: 'Map legend', icon: MapPinned },
    { key: 'help', title: 'How it works', icon: Info },
  ];

  return <div className="mv-page">
    <header className="mv-header">
      <div className="mv-header-brand"><div className="mv-emblem"><Layers3 size={22}/></div>
        <div><strong>GIS METAVERSE</strong><small>GIS Automation Lab · Dynamic Layer Management</small></div></div>
      <nav className="mv-header-actions" aria-label="GIS Metaverse navigation">
        <a href="/" className="mv-header-link"><ArrowLeft size={15}/> Dataset Manager</a>
        <a href="/?tab=upload" className="mv-header-primary"><UploadCloud size={15}/> Upload Dataset</a>
      </nav>
    </header>

    <div className="mv-subheader">
      <GroupFilter value={projectId} onChange={changeProject} options={projectOptions} label="PROJECT" ariaLabel="Filter GIS layers by project" />
      <GroupFilter value={group} onChange={changeGroup} options={groupOptions} label="LAYER CATEGORY" ariaLabel="Filter GIS layers by group" />
      <div className="mv-subheader-summary"><Database size={14}/>
        <span>{scopedLayers.length} dataset{scopedLayers.length === 1 ? '' : 's'}</span>
        <b>{visibleCount} visible</b></div>
      <button type="button" className="mv-refresh" title="Refresh layers from backend" onClick={() => refresh().catch(() => {})}>
        <RefreshCw size={16}/> Refresh</button>
    </div>

    <main className="mv-stage">
      <MetaverseMap layers={scopedLayers} basemap={basemap} filterSpec={filterSpec} focus={focus}
        onWarningsChange={setWarning} onFeatureSelect={setFeature} />
      <div className="mv-toolbar" role="toolbar" aria-label="GIS Metaverse tools">
        {toolItems.map(({key,title,icon:Icon}) => <ToolButton key={key} label={title}
          active={activeTool === key} onClick={() => setActiveTool(current => current === key ? null : key)}>
          <Icon size={20}/></ToolButton>)}
      </div>

      {activeTool && <section className="mv-sidepanel" aria-label={`${activeTool} tool panel`}>
        <div className="mv-panel-heading"><strong>{toolItems.find(item => item.key === activeTool)?.title}</strong>
          <button type="button" title="Close tool panel" aria-label="Close tool panel" onClick={() => setActiveTool(null)}><X size={18}/></button></div>
        {activeTool === 'layers' && <>
          <div className="mv-panel-help">Uploaded datasets are automatically organized by the group chosen during publication. Toggle a layer to draw it on the map.</div>
          <label className="mv-search"><Search size={16}/><input placeholder="Search uploaded layers" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search uploaded layers"/></label>
          <div className="mv-panel-scroll"><MetaverseCatalog layers={scopedLayers} search={search} selectedId={selectedId}
            savingId={savingId} onSelect={setSelectedId} onToggle={toggleLayer} onZoom={zoomLayer}
            onSettings={setSettingsId} onAttributes={setAttributeId}/></div>
          {selected && <div className="mv-selection-summary">
            <strong>{selected.name}</strong><span>{selected.geometry_type} · {selected.feature_count?.toLocaleString()} features</span>
            <button type="button" onClick={() => setSettingsId(selected.id)}><Settings2 size={15}/> Style, labels & fields</button>
          </div>}
        </>}
        {activeTool === 'basemaps' && <div className="mv-panel-scroll mv-choice-list">
          {Object.entries(BASEMAPS).map(([key, value]) => <button key={key} type="button"
            aria-pressed={basemap === key} className={basemap === key ? 'selected' : ''} onClick={() => setBasemap(key)}>
            <MapIcon size={16}/><span>{value.name}</span>{basemap === key && <CheckCircle2 size={17}/>}</button>)}
          <p className="mv-note">Basemap imagery is supplied by third parties and needs an internet connection.</p>
        </div>}
        {activeTool === 'filter' && <div className="mv-panel-scroll mv-filter-form">
          <p className="mv-panel-help">Filter features currently loaded into the map from WFS. Backend data is not modified.</p>
          <form onSubmit={updateFilter}>
            <label>Vector layer<select value={filterDraft.layerId} onChange={e => setFilterDraft({layerId:e.target.value,field:'',value:''})}>
              <option value="">Select a layer</option>
              {scopedLayers.filter(item => item.geometry_type !== 'Raster' && item.is_visible).map(layer =>
                <option key={layer.id} value={layer.id}>{layer.name}</option>)}</select></label>
            <label>Attribute field<select value={filterDraft.field} disabled={!filterLayer} onChange={e => setFilterDraft(current => ({...current,field:e.target.value}))}>
              <option value="">Select a field</option>
              {(filterLayer?.field_names || []).map(field => <option key={field} value={field}>{field}</option>)}</select></label>
            <label>Contains text<input value={filterDraft.value} onChange={e => setFilterDraft(current => ({...current,value:e.target.value}))} placeholder="Type a field value" /></label>
            <div className="mv-filter-actions"><button type="submit" className="mv-apply">Apply filter</button>
              <button type="button" onClick={() => {setFilterDraft({layerId:'',field:'',value:''});setFilterSpec(null);}}>Clear</button></div>
          </form>
          {filterSpec && <p className="mv-filter-active">Active: {filterSpec.field} contains “{filterSpec.value}”</p>}
        </div>}
        {activeTool === 'legend' && <div className="mv-panel-scroll mv-legend">
          {scopedLayers.filter(item => item.is_visible).length === 0 ? <p className="mv-muted">No visible layers.</p>
            : scopedLayers.filter(item => item.is_visible).map(item => {
              const entries = legendEntries(item);
              return <section key={item.id} className="mv-legend-group">
                <div className="mv-legend-parent"><span className="mv-symbol" style={{
                  backgroundColor: ['outline', 'none'].includes(styleMode(item)) ? 'transparent' : layerColor(item),
                  border: styleMode(item) === 'outline' ? `2px solid ${layerColor(item)}`
                    : styleMode(item) === 'none' ? '1px dashed #9ca3af' : undefined,
                }}/>
                  <strong>{item.name}</strong><small>{styleMode(item) === 'outline' ? 'Boundary outline' : styleMode(item) === 'none' ? 'Data only' : item.geometry_type}</small></div>
                {entries.length > 0 && <>
                  <p className="mv-legend-field">Categories by {item.style.categorized.field}</p>
                  {entries.map(entry => <div key={entry.value} className="mv-legend-category">
                    <span className="mv-symbol" style={{ backgroundColor: entry.color }}/>
                    <span title={entry.value}>{entry.value}</span></div>)}
                  <div className="mv-legend-category"><span className="mv-symbol"
                    style={{ backgroundColor: item.style.categorized.default_color }}/><span>Other values</span></div>
                </>}
              </section>;
            })}
        </div>}
        {activeTool === 'help' && <div className="mv-panel-scroll mv-help">
          <p><b>Upload:</b> choose a shapefile ZIP or GeoTIFF in Dataset Manager and select its Group and optional Project ID.</p>
          <p><b>Layers:</b> uploaded datasets appear automatically here. Switch visibility on, then use Zoom to locate them.</p>
          <p><b>Configure:</b> set color, label field, popup fields and attributes for any uploaded dataset.</p>
          <p><b>Inspect:</b> click a displayed vector feature or open its attribute table.</p>
          <p><b>Data services:</b> vectors are fetched through Automation's WFS proxy and rasters through its WMS tile proxy.</p>
          <p className="mv-note">RUDA-specific drone workflows, hard-coded project layers and legacy APIs are not part of this generic test page.</p>
        </div>}
      </section>}

      {warning && <div className="mv-map-warning" role="status"><AlertCircle size={16}/><span>{warning}</span>
        <button type="button" aria-label="Dismiss warning" onClick={() => setWarning('')}><X size={14}/></button></div>}
      {loading && <div className="mv-map-state">Connecting to the GIS Automation layer catalog…</div>}
      {!loading && error && <div className="mv-map-state error">Cannot load layer catalog: {error}
        <button type="button" onClick={() => refresh().catch(() => {})}>Retry</button></div>}
      {!loading && !error && scopedLayers.length === 0 && <div className="mv-map-state">
        <Layers3 size={27}/><strong>No datasets in this selection</strong>
        <p>Publish your first dataset or choose a different project/group.</p><a href="/?tab=upload">Upload GIS Dataset</a></div>}
      {!loading && started && scopedLayers.length > 0 && visibleCount === 0 &&
        <div className="mv-map-hint">All layers are hidden. Open Layers and enable a dataset to display it.</div>}
      <MapFeaturePanel feature={feature} layer={featureLayer} onClose={() => setFeature(null)}
        onZoom={zoomLayer} onAttributes={setAttributeId}/>
      {settingsLayer && <div className="mv-settings-drawer"><LayerSettings
        layer={settingsLayer} layers={layers} onClose={() => setSettingsId(null)}
        onUpdated={saveFromSettings} onDeleted={deleteFromSettings} onZoom={zoomLayer} notify={notify}/></div>}
      {attributeLayer && <AttributeTable key={attributeLayer.id} layer={attributeLayer} layers={layers} onClose={() => setAttributeId(null)} />}
      {notice && <div className={`mv-notice ${notice.type}`} role="status"><span>{notice.message}</span>
        <button type="button" aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={15}/></button></div>}
      <footer className="mv-statusline"><span>Automation Test Environment</span>
        <span>EPSG:4326 · WFS / WMS · Live Layer Catalog</span></footer>
    </main>
  </div>;
}
