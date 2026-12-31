import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Layers3, UploadCloud, Map, Database, CheckCircle2, AlertCircle, Globe2,
  Eye, EyeOff, ChevronRight, ChevronDown, Pencil, Trash2, Crosshair, Table2, SlidersHorizontal,
  RefreshCcw, FilePlus2, X, Search,
} from 'lucide-react';
import { api } from './api';
import UploadForm from './components/UploadForm';
import MapPanel from './components/MapPanel';
import LayerSettings from './components/LayerSettings';
import AttributeTable from './components/vector/AttributeTable';
import LandInformation from './pages/LandInformation/LandInformation';
import './dataset-manager.css';
import ConnectionDialog from './components/ConnectionDialog';

function geometryIcon(type) {
  return type === 'Point' ? '●' : type === 'Line' ? '〰' : '⬡';
}

export default function App() {
  const [draftPreview, setDraftPreview] = useState(null);
  const [connectionOpen, setConnectionOpen] = useState(true);
  const closeConnection = useCallback(() => setConnectionOpen(false), []);
  const previewBounds = useMemo(()=>draftPreview?.bbox?.join(',') || '',[draftPreview]);
  const [layers, setLayers] = useState([]);
  const [layerSearch, setLayerSearch] = useState('');
  const [expandedLayerGroups, setExpandedLayerGroups] = useState(() => new Set());
  const [openLayerActionsId, setOpenLayerActionsId] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [activeTab, setActiveTab] = useState(new URLSearchParams(window.location.search).get('tab') === 'upload' ? 'upload' : 'layers');
  const [activePage, setActivePage] = useState('gis');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [zoomTarget, setZoomTarget] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(()=>{if(previewBounds) setZoomTarget({bbox:previewBounds.split(',').map(Number),token:Date.now()});},[previewBounds]);
  const selectedLayer = layers.find(item => item.id === selectedId) || null;

  const notify = useCallback((message, type = 'success') => {
    setToast({ message, type, key: Date.now() });
  }, []);

  const refresh = useCallback(async () => {
    const list = await api.layers();
    setLayers(list);
    setLoading(false);
    return list;
  }, []);

  useEffect(() => {
    refresh().catch(e => {
      setLoading(false);
      notify(`Could not load the layer catalog: ${e.message}`, 'error');
    });
  }, [refresh, notify]);

  const mapLayers = useMemo(()=>draftPreview?[...layers,draftPreview]:layers,[layers,draftPreview]);
  const allGroups = useMemo(() => Object.entries(layers.filter(layer => `${layer.name || ''} ${layer.group || ''} ${layer.geometry_type || ''}`.toLowerCase().includes(layerSearch.trim().toLowerCase())).reduce((obj, layer) => {
    const key = layer.group || 'Uploaded Layers';
    (obj[key] ||= []).push(layer);
    return obj;
  }, {})), [layers, layerSearch]);

  const handleUpdated = async (id, patch, refreshOnly = false) => {
    if (!refreshOnly && patch) await api.update(id, patch);
    await refresh();
  };

  const onUploaded = async layer => {
    await refresh();
    setSelectedId(layer.id);
    setZoomTarget({ bbox: layer.bbox, token: Date.now() });
    setSettingsOpen(true);
    setActiveTab('layers');
  };

  const handleDeleted = async id => {
    await api.remove(id);
    if (selectedId === id) { setSelectedId(null); setSettingsOpen(false); setTableOpen(false); }
    await refresh();
  };

  const toggle = async (item) => {
    try { await api.update(item.id, { is_visible: !item.is_visible }); await refresh(); }
    catch (e) { notify(e.message, 'error'); }
  };

  return (
    <div className="app-shell">
      {connectionOpen && <ConnectionDialog onClose={closeConnection} />}
      <aside className="sidebar">
        <div className="brand"><div className="brand-logo"><Layers3 size={22}/></div><div><strong>GIS Automation</strong><span>DATA MANAGEMENT</span></div></div>
        
        <div className="nav-heading">WORKSPACE</div><div className="sidebar-tabs">
          <button
              className={activePage === 'land' ? 'active' : ''}
             onClick={() => {
              window.open('/land-information', '_blank', 'noopener,noreferrer');
            }}
            >
              <Map size={17} /> Land Information
            </button>
          <a className="metaverse-nav" href="/gis-metaverse"><Globe2 size={17}/> GIS Metaverse</a>
          <button className={activeTab === 'layers' ? 'active' : ''} onClick={() => setActiveTab('layers')}><Layers3 size={17}/> Map Layers</button>
          <button className={activeTab === 'upload' ? 'active' : ''} onClick={() => setActiveTab('upload')}><UploadCloud size={17}/> Upload dataset</button>
        </div>
        {activePage === 'land' ? null : activeTab === 'upload' ? (
          <div className="sidebar-content"><div className="sidebar-content-title"><span>DATA CATALOG / NEW</span><h3>Add a dataset</h3><p>Upload a vector or raster file, review its details and publish it to the map.</p></div><UploadForm
  layers={layers}
  onUploaded={onUploaded}
  notify={notify}
  onPreview={setDraftPreview}
/></div>
        ) : (
          <div className="sidebar-content">
            <div className="list-title"><div><span className="mini-eyebrow">DATA CATALOG</span><h3>Published layers <em>{layers.length}</em></h3></div><button className="icon-button" title="Refresh layers" onClick={() => refresh().catch(e => notify(e.message, 'error'))}><RefreshCcw size={16}/></button></div>
            <div className="catalog-summary"><div><strong>{layers.length}</strong><span>DATASETS</span></div><div><strong>{layers.filter(item => item.is_visible).length}</strong><span>VISIBLE ON MAP</span></div></div>
            <label className="catalog-search"><Search size={16}/><input value={layerSearch} onChange={event => setLayerSearch(event.target.value)} placeholder="Search layers or groups" aria-label="Search layers or groups" />{layerSearch && <button type="button" aria-label="Clear layer search" onClick={() => setLayerSearch('')}><X size={15}/></button>}</label>
            {loading ? <p className="sidebar-empty">Connecting to database…</p> : layers.length === 0 ? (
              <div className="no-layers"><FilePlus2 size={30}/><strong>No layers imported yet</strong><p>Start with a sample vector or raster.</p><button className="button primary" onClick={() => setActiveTab('upload')}>Upload first layer</button></div>
            ) : allGroups.length === 0 ? <div className="no-layers"><Search size={24}/><strong>No matching layers</strong><p>Try a different name or group.</p><button className="button secondary" onClick={() => setLayerSearch('')}>Clear search</button></div> : allGroups.map(([group, items]) => {
              const groupExpanded = expandedLayerGroups.has(group);
              return <div key={group} className="layer-group">
                <button type="button" className="layer-group-header w-full border-0 bg-transparent text-left" aria-expanded={groupExpanded} onClick={() => setExpandedLayerGroups(current => {
                  const next = new Set(current);
                  if (next.has(group)) next.delete(group);
                  else next.add(group);
                  return next;
                })}>
                  <Database size={14}/>{group}<span>{items.length}</span>
                  {groupExpanded ? <ChevronDown size={15}/> : <ChevronRight size={15}/>}
                </button>
                {groupExpanded && items.map(layer => <div className={`layer-row ${selectedId === layer.id ? 'selected' : ''}`} key={layer.id}>
                  <button className="layer-visibility" aria-label={`${layer.is_visible ? 'Hide' : 'Show'} ${layer.name}`} title="Toggle visibility" onClick={() => toggle(layer)}>{layer.is_visible ? <Eye size={17}/> : <EyeOff size={17}/>}</button>
                  <button className="layer-select" onClick={() => { setSelectedId(layer.id); setSettingsOpen(true); }}>
                    <span className="layer-geometry-icon" style={{ color: layer.style?.color || '#2563eb' }}>{geometryIcon(layer.geometry_type)}</span>
                    <span className="layer-text"><strong>{layer.name}</strong><small>{layer.geometry_type==='Raster'?'WMS raster':`${(layer.feature_count ?? 0).toLocaleString()} features · ${layer.publication?.kind==='wfs'?'WFS':'PostGIS legacy'}`} </small></span>
                    <ChevronRight size={15}/>
                  </button>
                  <button
                    type="button"
                    className="layer-actions-toggle"
                    aria-label={`${openLayerActionsId === layer.id ? 'Close' : 'Open'} actions for ${layer.name}`}
                    aria-haspopup="menu"
                    aria-expanded={openLayerActionsId === layer.id}
                    onClick={() => setOpenLayerActionsId(openLayerActionsId === layer.id ? null : layer.id)}
                  >
                    <ChevronDown size={16}/>
                  </button>
                  {openLayerActionsId === layer.id && <div className="layer-actions-menu" role="menu" aria-label={`${layer.name} actions`}>
                    <button type="button" role="menuitem" onClick={() => {
                      setSelectedId(layer.id);
                      setSettingsOpen(true);
                      setOpenLayerActionsId(null);
                    }}>
                      <Pencil size={15}/> Edit layer
                    </button>
                    <button type="button" role="menuitem" className="danger" onClick={async () => {
                      setOpenLayerActionsId(null);
                      if (!window.confirm(`Remove "${layer.name}" and its published data? This cannot be undone.`)) return;
                      try {
                        await handleDeleted(layer.id);
                      } catch (error) {
                        notify(error.message, 'error');
                      }
                    }}>
                      <Trash2 size={15}/> Remove layer
                    </button>
                  </div>}
                </div>)}
              </div>;
            })}
            {layers.length > 0 && <a className="metaverse-layer-link" href={selectedId ? `/gis-metaverse?layer=${encodeURIComponent(selectedId)}` : '/gis-metaverse'}><Globe2 size={16}/> View published layers in GIS Metaverse</a>}
            {layers.length > 0 && <button className="button dashed full add-another" onClick={() => setActiveTab('upload')}><FilePlus2 size={16}/> Add another dataset</button>}
          </div>
        )}

      </aside>
      <div className={activePage === 'land' ? 'main-column land-page-mode' : 'main-column'}>
        {activePage === 'land' ? (
          <div className="w-full h-full min-h-0 flex-1 overflow-hidden">
            <LandInformation />
          </div>
        ) : (
          <>
        <header className="topbar"><div className="topbar-title"><span>GIS AUTOMATION / ADMIN WORKSPACE</span><h1>Dataset Manager</h1><p>Manage your spatial data in one place.</p></div><div className="topbar-actions"><a href={selectedId ? `/gis-metaverse?layer=${encodeURIComponent(selectedId)}` : '/gis-metaverse'} className="metaverse-topbar-link"><Globe2 size={15}/> GIS Metaverse</a><button className="button topbar-upload" onClick={() => setActiveTab('upload')}><UploadCloud size={16}/> Upload dataset</button></div></header>
        <div className="workspace">
          <div className="map-workspace"><MapPanel layers={mapLayers} selectedLayer={selectedLayer} onOpenAttributes={() => setTableOpen(true)} zoomTarget={zoomTarget}/>
            {tableOpen && selectedLayer && (
              <AttributeTable
                layer={selectedLayer}
                layers={layers}
                onClose={() => setTableOpen(false)}
              />
            )}
          </div>
          {settingsOpen && selectedLayer && <LayerSettings
  layer={selectedLayer}
  layers={layers}
  onClose={() => setSettingsOpen(false)}
  onUpdated={handleUpdated}
  onDeleted={handleDeleted}
  onZoom={item => setZoomTarget({ bbox: item.bbox, token: Date.now() })}
  notify={notify}
/>} 
        </div>
        
          </>
        )}
      </div>
      {toast && <div role="status" key={toast.key} className={`toast ${toast.type === 'error' ? 'error' : 'success'}`}>{toast.type === 'error' ? <AlertCircle size={19}/> : <CheckCircle2 size={19}/>}<span>{toast.message}</span><button aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={16}/></button></div>}
    </div>
  );
}
