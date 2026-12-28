import { useMemo, useState } from 'react';
import { Database, FileCheck2, LoaderCircle, Send } from 'lucide-react';
import { api } from '../../api';
import { rasterGroup } from './rasterConfig';

const sizeLabel = bytes => bytes >= 1024 ** 3
  ? `${(bytes / (1024 ** 3)).toFixed(2)} GB`
  : `${(bytes / (1024 ** 2)).toFixed(1)} MB`;

/** No browser file transfer. Select a file on the server, or a WMS coverage
 * already published in the configured GeoServer workspace. */
export default function ServerRasterPublisher({ mode, layers = [], onUploaded, notify }) {
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [rasterType, setRasterType] = useState('dsm');
  const [captureDate, setCaptureDate] = useState('');
  const [name, setName] = useState('');
  const [coverageName, setCoverageName] = useState('');
  const [files, setFiles] = useState([]);
  const [relativePath, setRelativePath] = useState('');
  const [busy, setBusy] = useState('');
  const [opacity, setOpacity] = useState(1);
  const [visible, setVisible] = useState(true);

  const knownProjects = useMemo(() => [...new Map(
    layers.filter(layer => layer.project_id != null && layer.publication?.raster_storage?.project_name)
      .map(layer => [String(layer.project_id), layer.publication.raster_storage.project_name]),
  ).entries()], [layers]);
  const changeProject = value => {
    setProjectId(value);
    setProjectName(knownProjects.find(([id]) => id === String(value))?.[1] || '');
    setFiles([]);
    setRelativePath('');
  };
  const changeType = value => { setRasterType(value); setFiles([]); setRelativePath(''); };
  const changeName = value => { setProjectName(value); setFiles([]); setRelativePath(''); };

  const validate = () => {
    if (!Number.isSafeInteger(Number(projectId)) || Number(projectId) <= 0 || !projectName.trim()) {
      throw new Error('Enter a valid Project ID and Project Name.');
    }
    if (rasterType === 'drone' && !captureDate) throw new Error('Drone imagery requires a capture date.');
  };
  const common = () => ({
    project_id: Number(projectId), project_name: projectName.trim(),
    raster_type: rasterType, capture_date: captureDate,
  });

  const findFiles = async () => {
    try {
      validate();
      setBusy('scan');
      const list = await api.serverRasterFiles(common());
      setFiles(list.files || []);
      setRelativePath('');
      if (!(list.files || []).length) notify('No GeoTIFFs found. Place the raster in the approved central server_files directory and scan again.', 'error');
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(''); }
  };

  const publish = async event => {
    event.preventDefault();
    try {
      validate();
      if (!name.trim()) throw new Error('Enter a layer name.');
      if (mode === 'server' && !relativePath) throw new Error('Select a server GeoTIFF from the list.');
      if (mode === 'geoserver' && !coverageName.trim()) throw new Error('Enter the published GeoServer coverage name.');
      setBusy('publish');
      const payload = {
        ...common(), name: name.trim(), raster_opacity: opacity, is_visible: visible,
        ...(mode === 'server' ? { relative_path: relativePath } : { coverage_name: coverageName.trim() }),
      };
      const created = mode === 'server'
        ? await api.publishServerRaster(payload)
        : await api.registerGeoServerRaster(payload);
      notify(`${created.name} verified and registered as WMS. Available in the layer panel now.`);
      await onUploaded(created);
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(''); }
  };

  return <form className="upload-form" onSubmit={publish}>
    <div className="preview-card">
      <strong>{mode === 'server' ? 'Publish existing server GeoTIFF' : 'Register an existing GeoServer raster'}</strong>
      <p className="form-hint">{mode === 'server'
        ? 'The GeoTIFF stays on the GIS server. Django registers its path in GeoServer; no file upload, queue or GDAL conversion is required.'
        : 'GeoServer already has this raster published. Add its WMS coverage to the project catalog without uploading or republishing it.'}</p>
    </div>
    <label className="field-label">Layer name</label>
    <input required maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="Chahar Bagh DSM" />
    <label className="field-label">Project ID</label>
    <input type="number" min="1" step="1" required value={projectId} onChange={e => changeProject(e.target.value)} list="server-raster-projects" />
    <datalist id="server-raster-projects">{knownProjects.map(([id, title]) =>
      <option key={id} value={id} label={`${title} (Project ${id})`} />)}</datalist>
    <label className="field-label">Project name</label>
    <input required maxLength={120} value={projectName} onChange={e => changeName(e.target.value)} placeholder="Chahar Bagh" />
    <label className="field-label">Raster category</label>
    <select value={rasterType} onChange={e => changeType(e.target.value)}>
      <option value="dsm">DSM — Digital Surface Model</option>
      <option value="dtm">DTM — Digital Terrain Model</option>
      <option value="drone">Drone Imagery</option>
      <option value="ortho">Orthomosaic / Orthophoto</option>
      <option value="other">Other Raster</option>
    </select>
    <p className="form-hint">This layer appears in GIS Metaverse under <strong>{rasterGroup(rasterType)}</strong> for the selected project.</p>
    <label className="field-label">Capture / survey date {rasterType === 'drone' ? '(required)' : '(optional)'}</label>
    <input type="date" required={rasterType === 'drone'} value={captureDate} onChange={e => setCaptureDate(e.target.value)} />
    {mode === 'server' ? <>
      <button type="button" className="button secondary full" disabled={!!busy} onClick={findFiles}>
        {busy === 'scan' ? <LoaderCircle className="spin" size={15}/> : <Database size={15}/>} Find GeoTIFFs on GIS server
      </button>
      <label className="field-label">Raster file on the GIS server</label>
      <select aria-label="Existing server GeoTIFF" value={relativePath} onChange={e => setRelativePath(e.target.value)}>
        <option value="">{files.length ? 'Select a server raster' : 'No files listed — scan the folder first'}</option>
        {files.map(file => <option key={file.relative_path} value={file.relative_path}>
          {file.filename} ({sizeLabel(file.size_bytes)})
        </option>)}
      </select>
      {relativePath && <p className="form-hint" style={{overflowWrap:'anywhere'}}>{relativePath}</p>}
      <p className="form-hint">Approved central folder: <code>RASTER_STORAGE_ROOT/server_files/</code> (or legacy project folders). Files must be readable by both Django and GeoServer. Project association is stored in the layer catalog.</p>
    </> : <>
      <label className="field-label">Existing GeoServer coverage name</label>
      <input required placeholder="e.g. chahar_bagh_dsm" value={coverageName} onChange={e => setCoverageName(e.target.value)} />
      <p className="form-hint">Enter the coverage name (without workspace prefix) in the configured GeoServer workspace. The raster remains owned by GeoServer.</p>
    </>}
    <label className="field-label">Raster opacity: {opacity.toFixed(2)}</label>
    <input type="range" min="0" max="1" step="0.05" value={opacity} onChange={e => setOpacity(Number(e.target.value))} />
    <label className="switch-line"><span>Show on the map after publication</span>
      <input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />
    </label>
    <button type="submit" className="button primary full" disabled={!!busy || (mode === 'server' && !relativePath)}>
      {busy === 'publish' ? <LoaderCircle className="spin" size={16}/> : <Send size={16}/>}
      {busy === 'publish' ? 'Verifying GeoServer WMS…' : 'Publish and add to GIS Metaverse'}
    </button>
    <p className="form-hint"><FileCheck2 size={13} style={{verticalAlign:'middle'}} /> A published WMS image is verified before the layer is saved. Vector WFS publishing remains unchanged.</p>
  </form>;
}
