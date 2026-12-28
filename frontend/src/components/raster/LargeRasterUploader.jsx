import { useEffect, useRef, useState } from 'react';
import { ArrowUpFromLine, FileCheck2, LoaderCircle, CheckCircle2, RefreshCcw, AlertTriangle } from 'lucide-react';
import { api } from '../../api';
import RasterValidationReport from './RasterValidationReport';

const CHUNK_RETRIES = 3;
const humanBytes = bytes => `${(Number(bytes || 0) / 1024 ** 3).toFixed(2)} GiB`;
const keyFor = (file, projectId) =>
  `gis-large-raster:${projectId}:${file.name}:${file.size}:${file.lastModified}`;
const progressFor = record => record?.size ? Math.min(100, Math.round(100 * Number(record.uploaded_bytes || 0) / Number(record.size))) : 0;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export default function LargeRasterUploader({ file, name, projectId, projectName, rasterType,
  captureDate, onUploaded, notify }) {
  const [session, setSession] = useState(null);
  const [sending, setSending] = useState(false);
  const [approving, setApproving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [opacity, setOpacity] = useState(1);
  const [optimize, setOptimize] = useState(false);
  const [message, setMessage] = useState('');
  const abortRef = useRef(null);
  const notifiedLayer = useRef(null);
  const sessionKey = file ? keyFor(file, projectId) : '';

  const applyStatus = next => {
    setSession(next);
    setProgress(progressFor(next));
    if (next?.state === 'failed') {
      setMessage(next.error || 'Raster processing failed. Review the Django raster job log.');
    } else if (next?.state === 'awaiting_approval') {
      setMessage('GDAL inspection completed. Review the report and approve GeoServer publication.');
    } else if (next?.state === 'published') {
      setMessage('GeoServer publication succeeded. Verifying the layer in the catalog…');
    }
    return next;
  };

  useEffect(() => {
    let alive = true;
    abortRef.current?.abort();
    notifiedLayer.current = null;
    setSession(null); setProgress(0); setMessage(''); setOptimize(false);
    if (sessionKey) {
      let stored;
      try { stored = localStorage.getItem(sessionKey); } catch { /* Storage disabled. */ }
      if (stored) api.rasterUploadStatus(stored).then(next => {
        if (!alive) return;
        applyStatus(next);
      }).catch(err => {
        if (!alive) return;
        // Retain the saved ID on temporary connectivity failures; don't lose a multi-GB upload.
        setMessage(`Could not restore the previous upload (${err.message}). Use “Check saved upload” to retry.`);
      });
    }
    return () => { alive = false; abortRef.current?.abort(); };
  }, [sessionKey]);

  // Inspection and publication happen in Django's background worker. Poll the
  // session endpoint; do not report success just because an approval POST returned 202.
  useEffect(() => {
    if (!session?.upload_id || !['inspecting', 'publishing'].includes(session.state)) return;
    let alive = true;
    let timer;
    const poll = async () => {
      try {
        const next = await api.rasterUploadStatus(session.upload_id);
        if (!alive) return;
        applyStatus(next);
        if (['inspecting', 'publishing'].includes(next.state)) timer = setTimeout(poll, 2500);
      } catch (err) {
        if (alive) { setMessage(`Status temporarily unavailable: ${err.message}`); timer = setTimeout(poll, 6500); }
      }
    };
    timer = setTimeout(poll, 1200);
    return () => { alive = false; clearTimeout(timer); };
  }, [session?.upload_id, session?.state]);

  useEffect(() => {
    if (session?.state !== 'published' || !session.layer_id || notifiedLayer.current === String(session.layer_id)) return;
    notifiedLayer.current = String(session.layer_id);
    api.layers().then(layers => {
      const layer = layers.find(l => String(l.id) === String(session.layer_id));
      if (layer) {
        try { localStorage.removeItem(sessionKey); } catch { /* Storage disabled. */ }
        notify(`${layer.name} published successfully through GeoServer WMS.`);
        return onUploaded(layer);
      }
      notifiedLayer.current = null;
      setMessage('GeoServer publication completed, but the layer was not found in the catalog. Refresh to verify.');
    }).catch(err => {
      notifiedLayer.current = null;
      setMessage(`Published, but catalog verification failed: ${err.message}`);
    });
  }, [session?.state, session?.layer_id, sessionKey, notify, onUploaded]);

  const refresh = async () => {
    let id = session?.upload_id;
    if (!id) { try { id = localStorage.getItem(sessionKey); } catch { /* Storage disabled. */ } }
    if (!id) return;
    try { setMessage('Checking saved upload…'); applyStatus(await api.rasterUploadStatus(id)); }
    catch (err) { setMessage(`Unable to check saved upload: ${err.message}`); }
  };

  const upload = async () => {
    if (sending || !file || !name.trim() || !Number.isInteger(Number(projectId)) || Number(projectId) <= 0 || !projectName.trim()) {
      notify('Choose a raster, layer name, numeric Project ID, and Project Name.', 'error'); return;
    }
    if (rasterType === 'drone' && !captureDate) { notify('Drone imagery requires a capture date.', 'error'); return; }
    if (!window.crypto?.subtle || !window.isSecureContext) {
      notify('Secure browser context is required for SHA-256 chunk verification. Use localhost or HTTPS.', 'error'); return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setSending(true); setMessage('');
    try {
      let uploadInfo = session;
      if (!uploadInfo) {
        let stored;
        try { stored = localStorage.getItem(sessionKey); } catch { /* Storage disabled. */ }
        if (stored) {
          // Never start a second 8-GB upload if the original session is temporarily unreachable.
          uploadInfo = await api.rasterUploadStatus(stored);
        }
      }
      if (!uploadInfo) {
        uploadInfo = await api.createRasterUpload({
          filename: file.name, size: file.size, name: name.trim(), project_id: Number(projectId),
          project_name: projectName.trim(), raster_type: rasterType, capture_date: captureDate,
          configuration: { style: { raster_opacity: opacity }, is_visible: true },
        });
        try { localStorage.setItem(sessionKey, uploadInfo.upload_id); } catch { /* Storage disabled. */ }
      }
      applyStatus(uploadInfo);
      if (Number(uploadInfo.size) !== file.size || uploadInfo.filename !== file.name) {
        throw new Error('Saved upload metadata does not match the selected file.');
      }
      if (uploadInfo.state !== 'uploading') {
        setMessage(`Existing raster session is ${uploadInfo.state.replaceAll('_', ' ')}. Reuse it instead of uploading again.`);
        return;
      }
      let offset = Number(uploadInfo.uploaded_bytes || 0);
      if (offset < 0 || offset > file.size) throw new Error('Invalid server upload offset.');
      const chunkSize = Math.min(Number(uploadInfo.chunk_size) || 32 * 1024 * 1024, 32 * 1024 * 1024);
      while (offset < file.size) {
        if (controller.signal.aborted) throw new Error('Transfer paused. Choose the same file to resume.');
        const slice = file.slice(offset, Math.min(offset + chunkSize, file.size));
        const hashBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await slice.arrayBuffer()));
        const digest = Array.from(hashBytes, value => value.toString(16).padStart(2, '0')).join('');
        let completed = false;
        for (let attempt = 0; attempt < CHUNK_RETRIES && !completed; attempt += 1) {
          try {
            const next = await api.sendRasterChunk(uploadInfo.upload_id, offset, slice, digest, controller.signal);
            if (Number(next.uploaded_bytes) <= offset) throw new Error('Upload made no progress.');
            offset = Number(next.uploaded_bytes);
            completed = true;
          } catch (err) {
            if (controller.signal.aborted) throw err;
            // The server may have committed a chunk whose HTTP response was lost.
            const latest = await api.rasterUploadStatus(uploadInfo.upload_id);
            applyStatus(latest);
            if (latest.state !== 'uploading') throw new Error(`Upload entered ${latest.state}: ${latest.error || err.message}`);
            const remoteOffset = Number(latest.uploaded_bytes);
            if (remoteOffset > offset) { offset = remoteOffset; completed = true; }
            else if (remoteOffset !== offset || attempt === CHUNK_RETRIES - 1) throw err;
            else await sleep(500 * (attempt + 1));
          }
        }
        setProgress(Math.min(100, Math.round(100 * offset / file.size)));
      }
      setMessage('Transfer complete. Requesting GDAL inspection…');
      applyStatus(await api.finishRasterUpload(uploadInfo.upload_id));
    } catch (err) { setMessage(err.message); notify(err.message, 'error'); }
    finally { setSending(false); abortRef.current = null; }
  };

  const reinspect = async () => {
    if (!session) return;
    try {
      setApproving(true); setMessage('Starting GDAL inspection of the existing file…');
      applyStatus(await api.inspectRasterUpload(session.upload_id));
    } catch (err) { setMessage(err.message); notify(err.message, 'error'); }
    finally { setApproving(false); }
  };

  const approve = async () => {
    if (!session || session.state !== 'awaiting_approval') return;
    try {
      setApproving(true); setMessage('Approval submitted. Checking GeoServer publication status…');
      applyStatus(await api.approveRasterUpload(session.upload_id, Boolean(optimize || session.report?.requires_conversion)));
    } catch (err) { setMessage(err.message); notify(err.message, 'error'); }
    finally { setApproving(false); }
  };

  const cancel = async () => {
    if (!session || !window.confirm('Discard this unpublished raster transfer and its GDAL report?')) return;
    try {
      await api.cancelRasterUpload(session.upload_id);
      try { localStorage.removeItem(sessionKey); } catch { /* Storage disabled. */ }
      setSession(null); setProgress(0); setMessage('Unpublished raster transfer discarded.');
    } catch (err) { setMessage(err.message); notify(err.message, 'error'); }
  };

  const state = session?.state || '';
  const failedPublishing = state === 'failed' && session?.failed_phase === 'publish';
  return <div className="preview-card" aria-label="Raster upload and approval">
    <strong>Raster upload → GDAL inspection → GeoServer WMS</strong>
    <p className="form-hint">{file ? `${file.name} · ${humanBytes(file.size)}. ` : ''}Transfer in resumable, SHA-256 verified chunks. GDAL inspects the complete file automatically. Review and approve before publishing.</p>
    <label className="field-label" htmlFor="big-raster-opacity">Raster opacity: {opacity.toFixed(2)}</label>
    <input id="big-raster-opacity" type="range" min="0" max="1" step="0.05"
      disabled={sending || !!session?.upload_id} value={opacity} onChange={e => setOpacity(Number(e.target.value))}/>
    {session && <div role="status" className="form-hint">
      <div><b>Transfer:</b> {progress}% · <b>Stage:</b> {state.replaceAll('_', ' ')}</div>
      <progress max="100" value={progress} style={{width: '100%'}} aria-label="Raster transfer progress"/>
      <small>{humanBytes(session.uploaded_bytes)} / {humanBytes(session.size)} transferred</small>
    </div>}
    {['inspecting', 'publishing'].includes(state) && <p className="form-hint"><LoaderCircle size={15} className="spin"/> {state === 'inspecting' ? 'GDAL metadata inspection is running…' : 'GeoServer publishing and WMS verification are running…'}</p>}
    {session?.report && <RasterValidationReport report={session.report} optimize={optimize} onOptimize={setOptimize}/>}
    {message && <p className="form-hint" role="status">{message}</p>}
    {failedPublishing && <p className="form-hint" role="alert"><AlertTriangle size={15}/> Publication failed after upload. The backend may require a GeoServer fix; retrying inspection does not re-upload the file. Review the error before retrying.</p>}
    {(!state || state === 'uploading') && <button type="button" className="button primary full" disabled={!file || sending} onClick={upload}>
      {sending ? <LoaderCircle size={16} className="spin"/> : <ArrowUpFromLine size={16}/>}
      {sending ? 'Transferring raster…' : state ? 'Resume raster upload' : 'Upload raster and run GDAL inspection'}
    </button>}
    {state === 'queued' && <button className="button primary full" type="button" onClick={reinspect} disabled={approving}>
      <FileCheck2 size={16}/> Inspect existing raster (no re-upload)
    </button>}
    {state === 'failed' && <button className="button secondary full" type="button" onClick={reinspect} disabled={approving}>
      <FileCheck2 size={16}/> {failedPublishing ? 'Reinspect existing raster before republishing' : 'Retry GDAL inspection (no re-upload)'}
    </button>}
    {state === 'awaiting_approval' && <button className="button primary full" type="button" disabled={approving} onClick={approve}>
      {approving ? <LoaderCircle size={16} className="spin"/> : <FileCheck2 size={16}/>} Approve and publish to GeoServer WMS
    </button>}
    {state === 'published' && <p className="form-hint"><CheckCircle2 size={16}/> Backend reports published. Check Map Layers and GIS Metaverse.</p>}
    {sending && <button type="button" className="button secondary full" onClick={() => abortRef.current?.abort()}>Pause transfer (resumable)</button>}
    {(session || sessionKey) && !sending && <button type="button" className="button secondary full" onClick={refresh} disabled={approving}><RefreshCcw size={15}/> Check saved upload status</button>}
    {['uploading', 'queued', 'awaiting_approval', 'failed'].includes(state) && !sending && <button type="button" className="button secondary full" onClick={cancel}>Discard unpublished raster</button>}
    <p className="form-hint">The frontend never supplies a GeoServer file path: Django retains the raster in central storage and publishes its native server-side path. No second browser upload is needed after GDAL inspection.</p>
  </div>;
}
