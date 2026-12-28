import { useState, useEffect } from 'react';
import { ArrowUpFromLine, FileArchive, FileCheck2, LoaderCircle } from 'lucide-react';
import { api } from '../api';
import LargeRasterUploader from './raster/LargeRasterUploader';
import ServerRasterPublisher from './raster/ServerRasterPublisher';
import { inferRasterType, rasterGroup, rasterLabel } from './raster/rasterConfig';

const defaults = (preview) => ({
  style: { color: '#2563eb', line_width: 3, fill_opacity: .30, point_radius: 6, raster_opacity: 1 },
  show_labels: false, label_field: preview?.field_names?.[0] || '', label_size: 12, label_min_zoom: 10,
  show_attributes: preview?.geometry_type !== 'Raster', show_popup: preview?.geometry_type !== 'Raster',
  attribute_fields: preview?.field_names || [], popup_fields: preview?.field_names || [], is_visible: true,
});

function Fields({ names, value, change }) {
  return <div className="field-picker-list">{names.map(n => <label className="field-pick-row" key={n}>
    <input type="checkbox" checked={value.includes(n)} onChange={() => change(value.includes(n) ? value.filter(v=>v!==n) : [...value,n])}/><span>{n}</span>
  </label>)}</div>;
}
function Range({ name, value, min, max, step=1, change }) {
  return <div className="settings-field"><label>{name} <strong>{value}</strong></label><input type="range" min={min} max={max} step={step} value={value} onChange={e=>change(Number(e.target.value))}/></div>;
}
export default function UploadForm({ layers = [], onUploaded, notify, onPreview }) {
  const [datasetType, setDatasetType] = useState('vector');
  const [rasterWorkflow, setRasterWorkflow] = useState('upload');
  const [file, setFile] = useState(null);
  const [name, setName] = useState('');
  const [group, setGroup] = useState('Uploaded Layers');
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [rasterType, setRasterType] = useState('other');
  const [captureDate, setCaptureDate] = useState('');
  const [preview, setPreview] = useState(null);
  const [configuration, setConfiguration] = useState(defaults(null));
  const [busy, setBusy] = useState('');
  const [relationship, setRelationship] = useState({
  parent_layer_id: '',
  parent_field: '',
  child_field: '',
});

const parentLayers = layers.filter(
  layer => layer.geometry_type !== 'Raster'
);

const selectedParent = parentLayers.find(
  layer => String(layer.id) === relationship.parent_layer_id
);

const relationshipComplete =
  relationship.parent_layer_id &&
  relationship.parent_field &&
  relationship.child_field;

const relationshipStarted = Object.values(relationship).some(Boolean);
  const edit=(k,v)=>setConfiguration(c=>({...c,[k]:v}));
  const style=(k,v)=>setConfiguration(c=>({...c,style:{...c.style,[k]:v}}));
  const raster = preview?.geometry_type === 'Raster';
  const rasterSelected = datasetType === 'raster';
  const expectedExtension = rasterSelected ? /\.(tif|tiff|ecw|jp2|img)$/i : /\.zip$/i;
  const acceptFiles = rasterSelected ? '.tif,.tiff,.ecw,.jp2,.img' : '.zip';
  const switchDatasetType = nextType => {
    if (nextType === datasetType) return;
    setDatasetType(nextType);
    setRasterWorkflow('upload');
    setFile(null); setName(''); setPreview(null); setBusy('');
    setProjectId(''); setProjectName(''); setRasterType('other'); setCaptureDate('');
    setGroup('Uploaded Layers'); setConfiguration(defaults(null));
    setRelationship({ parent_layer_id: '', parent_field: '', child_field: '' });
  };
  const chooseFile = selected => {
    setPreview(null);
    if (selected && !expectedExtension.test(selected.name)) {
      setFile(null);
      notify(rasterSelected
        ? 'Raster mode accepts GeoTIFF, ECW, JPEG2000 and ERDAS IMG files only.'
        : 'Vector mode accepts Shapefile ZIP files only.', 'error');
      return;
    }
    setFile(selected);
    if (selected) {
      setName(selected.name.replace(/\.(zip|tiff?|ecw|jp2|img)$/i, '').replaceAll('_', ' '));
      if (rasterSelected) setRasterType(inferRasterType(selected.name));
    }
  };
  const knownProjects = [...new Map(layers.filter(layer => layer.project_id != null && layer.publication?.raster_storage?.project_name)
    .map(layer => [String(layer.project_id), layer.publication.raster_storage.project_name])).entries()];
  const selectProject = (value) => {
    setProjectId(value);
    const registeredName = knownProjects.find(([id]) => id === String(value))?.[1];
    setProjectName(registeredName || '');
  };
  const setNewRasterType = value => {
    setRasterType(value);
  };
  const currentGroup = rasterSelected ? rasterGroup(rasterType) : group;
  const previewCount = preview?.preview_geojson?.features?.length ?? 0;
  const previewComplete = !!preview && previewCount === preview.feature_count;
  useEffect(()=>{
    onPreview(preview?.preview_geojson ? {...configuration, id:'draft-preview', name:name||'Draft preview', geometry_type:preview.geometry_type, bbox:preview.bbox, preview_geojson:preview.preview_geojson, is_visible:true} : null);
  },[preview,configuration,name,onPreview]);
  useEffect(()=>()=>onPreview(null),[onPreview]);
  const makeFileForm=()=>{const d=new FormData();d.append('file',file);return d;};
  const inspect=async()=>{
    if (rasterSelected || !file || !expectedExtension.test(file.name)) return;
    setBusy('preview');setPreview(null);
    try{const p=await api.preview(makeFileForm());setPreview(p);setConfiguration(defaults(p));}
    catch(e){notify(e.message,'error');}finally{setBusy('');}
  };
  const publish=async e=>{
    e.preventDefault();
    if (rasterSelected || rasterWorkflow !== 'upload' || !file || !expectedExtension.test(file.name) || !preview || !name.trim()) return;
    const d=makeFileForm();d.append('name',name.trim());d.append('group',currentGroup);if(projectId)d.append('project_id',projectId);
    if (rasterSelected) {
      if (!projectId || !projectName.trim()) { notify('Raster uploads require Project ID and Project Name.', 'error'); return; }
      if (rasterType === 'drone' && !captureDate) { notify('Drone imagery requires a capture date.', 'error'); return; }
      d.append('project_name', projectName.trim());
      d.append('raster_type', rasterType);
      if (captureDate) d.append('capture_date', captureDate);
    }
    if (!rasterSelected && relationshipStarted && !relationshipComplete) {
  notify('Please select the parent layer, parent field and child field.', 'error');
  return;
}

const uploadConfiguration = {
  ...configuration,
  relationship: !rasterSelected && relationshipComplete
    ? {
        ...relationship,
        type: 'many-to-one',
      }
    : {},
};

d.append('configuration', JSON.stringify(uploadConfiguration));
setBusy('publish');
    try{const created=await api.upload(d);notify(`${created.name} published through ${created.publication.kind.toUpperCase()}.`);setPreview(null);await onUploaded(created);}
    catch(e){notify(e.message,'error');}finally{setBusy('');}
  };
  return <>
    <div className="upload-form dataset-type-section" style={{paddingBottom:0}}>
      <span className="field-label" id="dataset-type-title">Select dataset type</span>
      <div className="dataset-type-options" role="radiogroup" aria-labelledby="dataset-type-title">
        <label className={`dataset-type-option ${!rasterSelected ? 'selected' : ''}`}>
          <input type="radio" name="upload-dataset-type" value="vector" checked={!rasterSelected}
            onChange={() => switchDatasetType('vector')} />
          <span><strong>Vector Data</strong><small>Shapefile ZIP · WFS</small></span>
        </label>
        <label className={`dataset-type-option ${rasterSelected ? 'selected' : ''}`}>
          <input type="radio" name="upload-dataset-type" value="raster" checked={rasterSelected}
            onChange={() => switchDatasetType('raster')} />
          <span><strong>Raster Data</strong><small>GeoTIFF / imagery · GDAL + WMS</small></span>
        </label>
      </div>
      <p className="form-hint" role="status">{rasterSelected
        ? 'Raster mode: only raster uploads and raster publishing tools are enabled.'
        : 'Vector mode: only Shapefile ZIP uploads are enabled. Raster controls are unavailable.'}</p>
      {rasterSelected && <>
        <label className="field-label" htmlFor="raster-publishing-workflow">Raster publishing workflow</label>
        <select id="raster-publishing-workflow" value={rasterWorkflow}
          onChange={e => {setRasterWorkflow(e.target.value);setPreview(null);setFile(null);}}>
          <option value="upload">Upload raster → GDAL inspection → approve → GeoServer WMS</option>
          <option value="server">Publish a GeoTIFF already on the GIS server</option>
          <option value="geoserver">Register an existing GeoServer WMS raster</option>
        </select>
      </>}
    </div>
    {rasterSelected && rasterWorkflow !== 'upload' ? <ServerRasterPublisher key={rasterWorkflow} mode={rasterWorkflow} layers={layers}
      onUploaded={onUploaded} notify={notify} /> :
    <form className="upload-form" onSubmit={publish}>
    <div className="upload-zone"><FileArchive size={25}/>
      <strong>{file ? file.name : rasterSelected ? 'Choose a raster dataset' : 'Choose a vector dataset'}</strong>
      <span>{rasterSelected ? 'GeoTIFF, ECW, JPEG2000 or ERDAS IMG' : 'Shapefile ZIP only (maximum 40 MB)'}</span>
      <input key={datasetType} type="file" disabled={!!busy} accept={acceptFiles}
        aria-label={rasterSelected ? 'Select raster file' : 'Select vector Shapefile ZIP'}
        onChange={e => chooseFile(e.target.files?.[0] || null)}/>
    </div>
    <label className="field-label">Layer name</label><input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/>
    {rasterSelected ? <>
      <label className="field-label">Raster category</label>
      <select aria-label="Raster category" value={rasterType} onChange={e=>setNewRasterType(e.target.value)}>
        <option value="dsm">DSM — Digital Surface Model</option>
        <option value="dtm">DTM — Digital Terrain Model</option>
        <option value="drone">Drone Imagery — dated aerial survey</option>
        <option value="ortho">Orthomosaic / Orthophoto</option>
        <option value="other">Other georeferenced raster</option>
      </select>
      <p className="form-hint">GIS Metaverse placement: <b>{rasterGroup(rasterType)}</b> → {rasterLabel(rasterType)}. The project association is saved as layer metadata; files are not archived by project.</p>
    </> : <>
      <label className="field-label">Layer group</label><select value={group} onChange={e=>setGroup(e.target.value)}>
        {['Uploaded Layers','MASTERPLAN','ADMINISTRATIVE','BASE DATA','Hydrology','Private Housing Schemes','Drone Imagery','Change Detection','Topographic'].map(g=><option key={g}>{g}</option>)}
      </select>
      <p className="form-hint">GIS Metaverse placement: Layer group and optional Project ID control where this vector layer appears.</p>
    </>}
    <label className="field-label">Project ID {rasterSelected ? '(required)' : '(optional)'}</label>
    <input type="number" min="1" required={rasterSelected} value={projectId} onChange={e=>selectProject(e.target.value)} list="raster-existing-projects"/>
    <datalist id="raster-existing-projects">{knownProjects.map(([id, title]) => <option key={id} value={id} label={`${title} (Project ${id})`}/>)}</datalist>
    {rasterSelected && <>
      <label className="field-label">Project name (used for GIS Metaverse grouping)</label>
      <input type="text" required maxLength={120} value={projectName} placeholder="e.g. Chahar Bagh" onChange={e=>setProjectName(e.target.value)} />
      <p className="form-hint">Example: Chahar Bagh → Project 45 → DSM. The final raster is held in central GeoServer-accessible storage, not in a project archive.</p>
      <label className="field-label">Raster capture / survey date {rasterType === 'drone' ? '(required)' : '(optional)'}</label>
      <input type="date" required={rasterType === 'drone'} value={captureDate} onChange={e=>setCaptureDate(e.target.value)} />
    </>}
    {rasterSelected && file && <LargeRasterUploader file={file} name={name} projectId={projectId}
      projectName={projectName} rasterType={rasterType} captureDate={captureDate}
      onUploaded={onUploaded} notify={notify} />}
    {!rasterSelected && <button className="button secondary full" type="button" disabled={!!busy||!file} onClick={inspect}>{busy==='preview'?<LoaderCircle className="spin" size={15}/>:<FileCheck2 size={15}/>} Inspect dataset</button>}
    {!rasterSelected && preview&&<>
      <div className="preview-card"><strong>Validated · {raster?'WMS raster':'WFS vector'}</strong><div>{raster?`${preview.raster.width} × ${preview.raster.height} pixels · ${preview.raster.bands} bands · ${preview.raster.driver}`:`${preview.feature_count.toLocaleString()} ${preview.geometry_type} features`}</div><div>CRS: {preview.source_crs}</div><div>{raster?'Raster preview appears on map after publishing.':previewComplete?`Map preview: all ${previewCount.toLocaleString()} of ${preview.feature_count.toLocaleString()} features included.`:`Partial preview: ${previewCount.toLocaleString()} of ${preview.feature_count.toLocaleString()} features included. The preview limit does not restrict publication.`}</div></div>
      <div className="section-heading"><strong>Configure before publishing</strong></div>
      {!raster && (
  <>
    <div className="section-heading">
      <strong>Parent-child relationship (optional)</strong>
    </div>

    <label className="field-label">Parent layer</label>
    <select
      value={relationship.parent_layer_id}
      onChange={e => setRelationship({
        parent_layer_id: e.target.value,
        parent_field: '',
        child_field: '',
      })}
    >
      <option value="">No parent layer</option>
      {parentLayers.map(layer => (
        <option key={layer.id} value={layer.id}>
          {layer.name}
        </option>
      ))}
    </select>

    {relationship.parent_layer_id && (
      <>
        <label className="field-label">Parent field</label>
        <select
          value={relationship.parent_field}
          onChange={e => setRelationship(r => ({
            ...r,
            parent_field: e.target.value,
          }))}
        >
          <option value="">Select parent field</option>
          {(selectedParent?.field_names || []).map(field => (
            <option key={field} value={field}>{field}</option>
          ))}
        </select>

        <label className="field-label">Child reference field</label>
        <select
          value={relationship.child_field}
          onChange={e => setRelationship(r => ({
            ...r,
            child_field: e.target.value,
          }))}
        >
          <option value="">Select child field</option>
          {(preview.field_names || []).map(field => (
            <option key={field} value={field}>{field}</option>
          ))}
        </select>

        <p className="form-hint">
          The child field must contain values matching the selected parent field.
          Original GIS attributes will not be changed.
        </p>
      </>
    )}
  </>
)}
      {raster?<Range name="Raster opacity" value={configuration.style.raster_opacity} min={0} max={1} step={.05} change={v=>style('raster_opacity',v)}/>:<>
        <div className="settings-field color-field"><label>Color</label><input type="color" value={configuration.style.color} onChange={e=>style('color',e.target.value)}/></div>
        {preview.geometry_type==='Polygon'&&<Range name="Fill opacity" value={configuration.style.fill_opacity} min={0} max={1} step={.05} change={v=>style('fill_opacity',v)}/>}
        {preview.geometry_type==='Point'?<Range name="Point radius" value={configuration.style.point_radius} min={2} max={18} change={v=>style('point_radius',v)}/>:<Range name="Line width" value={configuration.style.line_width} min={.5} max={12} step={.5} change={v=>style('line_width',v)}/>}
        <label className="switch-line"><span>Enable labels</span><input type="checkbox" checked={configuration.show_labels} onChange={e=>edit('show_labels',e.target.checked)}/></label>
        {configuration.show_labels&&<><label className="field-label">Label field</label><select value={configuration.label_field} onChange={e=>edit('label_field',e.target.value)}>{preview.field_names.map(n=><option key={n}>{n}</option>)}</select>
        <Range name="Label size" value={configuration.label_size} min={8} max={26} change={v=>edit('label_size',v)}/><Range name="Minimum label zoom" value={configuration.label_min_zoom} min={0} max={22} change={v=>edit('label_min_zoom',v)}/></>}
        <label className="switch-line"><span>Attribute table</span><input type="checkbox" checked={configuration.show_attributes} onChange={e=>edit('show_attributes',e.target.checked)}/></label>
        {configuration.show_attributes&&<Fields names={preview.field_names} value={configuration.attribute_fields} change={v=>edit('attribute_fields',v)}/>}
        <label className="switch-line"><span>Feature popup</span><input type="checkbox" checked={configuration.show_popup} onChange={e=>edit('show_popup',e.target.checked)}/></label>
        {configuration.show_popup&&<Fields names={preview.field_names} value={configuration.popup_fields} change={v=>edit('popup_fields',v)}/>}
      </>}
      <button className="button primary full" type="submit" disabled={!!busy}>{busy==='publish'?<LoaderCircle className="spin" size={16}/>:<ArrowUpFromLine size={16}/>} {busy==='publish'?'Processing and publishing…':'Publish to GeoServer'}</button>
    </>}
    <p className="form-hint">{rasterSelected
      ? 'Raster uploads use resumable transfer, GDAL inspection, approval, and GeoServer WMS publishing. The backend uses its native server-side Windows path.'
      : 'Vector ZIP uploads use inspection, attribute configuration, and GeoServer WFS publication. Raster upload and GDAL controls are disabled in Vector mode.'}</p>
  </form>}
  </>;
}
