import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Database, Globe2, LoaderCircle, X } from 'lucide-react';
import { api } from '../api';

const initial = { database: { status: 'checking' }, geoserver: { status: 'checking' } };

export default function ConnectionDialog({ onClose }) {
  const [checks, setChecks] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const cancelRef = useRef(null);
  const dialogRef = useRef(null);
  const success = checks.database.status === 'connected' && checks.geoserver.status === 'connected';
  const failed = checks.database.status === 'failed' || checks.geoserver.status === 'failed';

  useEffect(() => {
    const previous = document.activeElement;
    cancelRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let timedOut = false;
    setChecks(initial);
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);

    const check = async (key, request, valid) => {
      try {
        const result = await request({ signal: controller.signal });
        if (!valid(result)) throw new Error('Unexpected response from the service.');
        if (active) setChecks(current => ({ ...current, [key]: { status: 'connected' } }));
      } catch (error) {
        if (!active) return;
        setChecks(current => ({ ...current, [key]: {
          status: 'failed',
          message: timedOut ? 'Connection timed out. Please try again.' : (error.message || 'Connection check failed.'),
        } }));
      }
    };
    Promise.all([
      check('database', api.health, result => result?.status === 'ok' && result?.database === 'connected'),
      check('geoserver', api.geoserverHealth, result => result?.status === 'ok'),
    ]).finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [attempt]);

  useEffect(() => {
    if (!success) return undefined;
    const timer = setTimeout(onClose, 900);
    return () => clearTimeout(timer);
  }, [success, onClose]);

  const onKeyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    if (event.key !== 'Tab') return;
    const buttons = [...dialogRef.current.querySelectorAll('button:not(:disabled)')];
    if (!buttons.length) return;
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  const row = (name, subtitle, Icon, check) => <div className={`connection-service ${check.status}`}>
    <div className="connection-service-icon"><Icon size={20}/></div>
    <div className="connection-service-text"><strong>{name}</strong><span>{subtitle}</span></div>
    <div className="connection-service-status">
      {check.status === 'checking' ? <><LoaderCircle size={17} className="connection-spinner"/> Checking</> :
       check.status === 'connected' ? <><CheckCircle2 size={17}/> Connected</> : <><AlertCircle size={17}/> Failed</>}
    </div>
    {check.message && <p className="connection-service-error">{check.message}</p>}
  </div>;

  return <div className="connection-overlay" onKeyDown={onKeyDown}>
    <section className="connection-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="connection-title" aria-describedby="connection-description">
      <button className="connection-close" onClick={onClose} aria-label="Cancel connection checks"><X size={19}/></button>
      <div className={`connection-hero ${success ? 'complete' : ''}`} aria-hidden="true">
        <span className="connection-orbit orbit-one"/><span className="connection-orbit orbit-two"/>
        <div className="connection-hero-icon">{success ? <CheckCircle2 size={30}/> : <Database size={28}/>}</div>
      </div>
      <div className="connection-heading"><span className="connection-eyebrow">GIS AUTOMATION</span>
        <h2 id="connection-title">{success ? 'You’re connected' : failed ? 'Connection needs attention' : 'Preparing your workspace'}</h2>
        <p id="connection-description">{success ? 'Your services are ready. Opening the dataset manager…' : failed ? 'One or more services could not be checked. Retry or continue to the workspace.' : 'Checking your spatial database and map server.'}</p>
      </div>
      <div className="connection-services" aria-live="polite" aria-atomic="true">
        {row('PostGIS', 'Spatial database', Database, checks.database)}
        {row('GeoServer', 'Map publishing service', Globe2, checks.geoserver)}
      </div>
      <div className="connection-actions">
        {failed && <button className="connection-retry" onClick={() => setAttempt(value => value + 1)}>Retry connection</button>}
        <button ref={cancelRef} className="connection-cancel" onClick={onClose}>{failed ? 'Continue to workspace' : 'Cancel'}</button>
      </div>
      <p className="connection-footnote">Service checks run automatically when you open this page.</p>
    </section>
  </div>;
}
