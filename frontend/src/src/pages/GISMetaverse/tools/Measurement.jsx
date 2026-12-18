import { useEffect, useRef, useState } from "react";
import * as turf from "@turf/turf";

// Simple distance / area measuring tool for the Mapview Toolbox.
// Click points on the map; double-click to finish. Uses mapbox-gl `map`.
const SRC = "toolbox-measure-src";
const LINE = "toolbox-measure-line";
const FILL = "toolbox-measure-fill";
const PTS = "toolbox-measure-pts";

const emptyFC = () => ({ type: "FeatureCollection", features: [] });

const fmtLength = (km) =>
  km < 1 ? `${(km * 1000).toFixed(1)} m` : `${km.toFixed(3)} km`;
const fmtArea = (sqm) =>
  `${sqm.toFixed(1)} m² · ${(sqm / 4046.8564224).toFixed(3)} acre · ${(
    sqm / 10000
  ).toFixed(3)} ha`;

export default function Measurement({ map }) {
  const [mode, setMode] = useState(null); // "distance" | "area" | null
  const [coords, setCoords] = useState([]);
  const coordsRef = useRef([]);

  const draw = (points, currentMode) => {
    if (!map || !map.getSource(SRC)) return;
    const features = points.map((p) => turf.point(p));
    if (points.length >= 2) {
      features.push(
        currentMode === "area" && points.length >= 3
          ? turf.polygon([[...points, points[0]]])
          : turf.lineString(points),
      );
    }
    map.getSource(SRC).setData({ type: "FeatureCollection", features });
  };

  const ensureLayers = () => {
    if (!map || map.getSource(SRC)) return;
    map.addSource(SRC, { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: FILL,
      type: "fill",
      source: SRC,
      filter: ["==", "$type", "Polygon"],
      paint: { "fill-color": "#22c55e", "fill-opacity": 0.25 },
    });
    map.addLayer({
      id: LINE,
      type: "line",
      source: SRC,
      paint: { "line-color": "#facc15", "line-width": 2.5 },
    });
    map.addLayer({
      id: PTS,
      type: "circle",
      source: SRC,
      filter: ["==", "$type", "Point"],
      paint: {
        "circle-radius": 4,
        "circle-color": "#ffffff",
        "circle-stroke-color": "#facc15",
        "circle-stroke-width": 2,
      },
    });
  };

  const cleanup = () => {
    if (!map) return;
    [PTS, LINE, FILL].forEach((id) => map.getLayer(id) && map.removeLayer(id));
    if (map.getSource(SRC)) map.removeSource(SRC);
  };

  useEffect(() => {
    if (!map || !mode) return undefined;
    ensureLayers();
    coordsRef.current = [];
    setCoords([]);
    const canvas = map.getCanvas();
    const previousCursor = canvas.style.cursor;
    canvas.style.cursor = "crosshair";
    map.doubleClickZoom?.disable();

    const onClick = (e) => {
      coordsRef.current = [...coordsRef.current, [e.lngLat.lng, e.lngLat.lat]];
      setCoords(coordsRef.current);
      draw(coordsRef.current, mode);
    };
    map.on("click", onClick);

    return () => {
      map.off("click", onClick);
      canvas.style.cursor = previousCursor;
      map.doubleClickZoom?.enable();
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, mode]);

  const reset = () => {
    coordsRef.current = [];
    setCoords([]);
    draw([], mode);
  };

  let result = "";
  if (mode === "distance" && coords.length >= 2) {
    result = fmtLength(turf.length(turf.lineString(coords), { units: "kilometers" }));
  } else if (mode === "area" && coords.length >= 3) {
    result = fmtArea(turf.area(turf.polygon([[...coords, coords[0]]])));
  }

  const btn = (active) =>
    `flex-1 rounded px-2 py-1.5 text-[12px] font-medium transition ${
      active
        ? "bg-emerald-600 text-white"
        : "bg-[#0a3327] text-white/80 hover:bg-[#0d4031]"
    }`;

  return (
    <div className="space-y-2 p-3 text-white">
      <p className="text-[11px] uppercase tracking-wide text-white/50">
        Measurement
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className={btn(mode === "distance")}
          onClick={() => setMode(mode === "distance" ? null : "distance")}
        >
          Distance
        </button>
        <button
          type="button"
          className={btn(mode === "area")}
          onClick={() => setMode(mode === "area" ? null : "area")}
        >
          Area
        </button>
      </div>
      {mode && (
        <div className="rounded border border-[#0c3d2d] bg-[#031a14] p-2 text-[12px]">
          <div className="text-white/60">
            {mode === "distance"
              ? "Click on the map to add points."
              : "Click 3 or more points to measure area."}
          </div>
          <div className="mt-1 font-semibold text-emerald-300">
            {result || "—"}
          </div>
          <button
            type="button"
            onClick={reset}
            className="mt-2 rounded bg-[#0a3327] px-2 py-1 text-[11px] text-white/80 hover:bg-[#0d4031]"
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
