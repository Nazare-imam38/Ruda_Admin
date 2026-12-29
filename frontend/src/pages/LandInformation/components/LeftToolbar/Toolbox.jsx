import { useState } from 'react';
import {
  ChevronRight,
  Compass,
  MapPin,
  Pentagon,
  Ruler,
} from 'lucide-react';

const measurementTools = [
  { id: 'distance', label: 'Distance', Icon: Ruler },
  { id: 'area', label: 'Area', Icon: Pentagon },
  { id: 'bearing', label: 'Bearing', Icon: Compass },
  { id: 'coordinate', label: 'Coordi...', Icon: MapPin },
];

export default function Toolbox({ measurementTool, onMeasurementToolChange }) {
  const [measurementExpanded, setMeasurementExpanded] = useState(true);

  return (
    <section className="shrink-0">
      <button
        type="button"
        className="flex min-h-[44px] w-full items-center justify-between border-b border-emerald-900/80 bg-[#04281f] px-3.5 text-left text-sm font-bold"
        aria-expanded={measurementExpanded}
        onClick={() => setMeasurementExpanded(value => !value)}
      >
        <span className="flex items-center gap-2">
          <Ruler size={16} /> MEASUREMENT
        </span>
        <ChevronRight size={17} />
      </button>
      {measurementExpanded && (
        <div className="grid grid-cols-4 gap-2 px-3 py-3">
          {measurementTools.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-transparent bg-slate-800 px-0 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-700"
              aria-pressed={measurementTool === id}
              title={id === 'coordinate' ? 'Coordinate' : label}
              onClick={() => onMeasurementToolChange(id)}
            >
              <span className="grid h-8 w-8 place-items-center rounded-md bg-slate-700/80 text-slate-400">
                <Icon size={18} />
              </span>
              <span className="whitespace-nowrap leading-4">{label}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
