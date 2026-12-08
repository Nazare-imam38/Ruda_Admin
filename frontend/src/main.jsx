
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import LandInformation from './pages/LandInformation/LandInformation';
import MetaverseDashboard from './pages/GISMetaverse/MetaverseDashboard';
import './styles.css';

const isLandPage = window.location.pathname === '/land-information';
const isMetaversePage = window.location.pathname.replace(/\/$/, '') === '/gis-metaverse';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isMetaversePage ? <MetaverseDashboard /> : isLandPage ? <LandInformation /> : <App />}
  </React.StrictMode>
);
