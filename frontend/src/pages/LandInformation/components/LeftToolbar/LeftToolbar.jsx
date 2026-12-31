import {
  Image,
  Layers3,
  Pentagon,
  PlugZap,
  Upload,
  Wrench,
} from 'lucide-react';

const tools = [
  { id: 'layers', label: 'Layer manager', Icon: Layers3 },
  { id: 'tools', label: 'Map tools', Icon: Wrench },
  { id: 'aoi', label: 'Draw AOI', Icon: Pentagon },
  { id: 'imagery', label: 'Raster Data', Icon: Image },
  { id: 'basemap', label: 'Basemap', Icon: PlugZap },
  { id: 'upload', label: 'Import Data', Icon: Upload },
];

export default function LeftToolbar({ activeTool, onToolChange }) {
  return (
    <nav
      className="absolute left-3 top-5 z-20 flex flex-col gap-1 bg-transparent p-0 max-sm:left-2 max-sm:top-3"
      aria-label="Map tools"
    >
      {tools.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className="grid h-9 w-9 place-items-center rounded-md border border-emerald-800 bg-[#062d24] text-white shadow-md transition-colors hover:bg-[#0a3327]"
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
