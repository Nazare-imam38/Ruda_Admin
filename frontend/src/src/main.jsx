
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import App from './App';
import LandInformation from './pages/LandInformation/LandInformation';
import MetaverseDashboard from './pages/GISMetaverse/MetaverseDashboard';
import MapLayout from './pages/Mapview/MapLayout';
import MapPage from './pages/Mapview/MapPage';
import './styles.css';

// The Mapview header's "logout" button navigates to /login. This lab project
// has no login screen, so show a simple page that links back to the map.
function LoginPlaceholder() {
  return (
    <div style={{ padding: 32, fontFamily: 'sans-serif' }}>
      <h2>Signed out</h2>
      <p>This test project has no login page yet.</p>
      <Link to="/mapview">Back to Mapview</Link>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/gis-metaverse" element={<MetaverseDashboard />} />
        <Route path="/land-information" element={<LandInformation />} />
        <Route element={<MapLayout />}>
          <Route path="/mapview" element={<MapPage />} />
          <Route path="/cadastral-map" element={<MapPage />} />
        </Route>
        <Route path="/login" element={<LoginPlaceholder />} />
        <Route path="*" element={<App />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);
