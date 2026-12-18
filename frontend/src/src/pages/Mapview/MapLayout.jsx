import { Outlet, useLocation } from "react-router-dom";
import useCadastralFilters from "../../hooks/useCadastralFilters";

// Provides the district / tehsil / mauza filters to MapPage through the
// router outlet context (MapPage reads them with useOutletContext()).
export default function MapLayout() {
  const location = useLocation();
  const enabled = ["/mapview", "/cadastral-map"].includes(
    location.pathname.toLowerCase(),
  );
  const filters = useCadastralFilters(enabled);

  return (
    <div className="app-layout">
      <main className="app-layout__main">
        <Outlet context={{ filters }} />
      </main>
    </div>
  );
}
