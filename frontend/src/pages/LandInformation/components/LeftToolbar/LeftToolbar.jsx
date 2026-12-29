import {
  Image,
  Layers3,
  Map,
  Pentagon,
  Upload,
  Wrench,
} from 'lucide-react';

const tools = [
  { id: 'layers', label: 'Layer manager', Icon: Layers3 },
  { id: 'tools', label: 'Map tools', Icon: Wrench },
  { id: 'aoi', label: 'Draw AOI', Icon: Pentagon },
  { id: 'imagery', label: 'Raster Data', Icon: Image },
  { id: 'basemap', label: 'Basemap', Icon: Map },
  { id: 'upload', label: 'Import Data', Icon: Upload },
];

export default function LeftToolbar({ activeTool, onToolChange }) {
  return (
    <nav
      className="absolute left-3 top-5 z-20 flex flex-col gap-0.5 rounded-lg bg-[#062d24]/95 px-0 py-1 shadow-xl ring-1 ring-white/10 max-sm:left-2 max-sm:top-3"
      aria-label="Map tools"
    >
      {tools.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={`grid h-9 w-9 place-items-center rounded-md border transition-colors ${
            activeTool === id
              ? 'border-emerald-500 bg-emerald-700 text-white shadow-inner'
              : 'border-transparent bg-transparent text-emerald-50 hover:bg-emerald-800'
          }`}
          aria-label={label}
          aria-pressed={activeTool === id}
          title={label}
          onClick={() => onToolChange(id)}
        >
          <Icon size={21} strokeWidth={2.2} />
        </button>
      ))}
    </nav>
  );
}
