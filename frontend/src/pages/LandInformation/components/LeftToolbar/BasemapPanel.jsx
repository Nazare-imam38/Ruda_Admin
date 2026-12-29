import { Check, Map } from 'lucide-react';
import { BASEMAPS } from './mapBasemaps';

export default function BasemapPanel({ basemap, onBasemapChange }) {
  return (
    <div className="grid grid-cols-2 gap-2 p-3">
      {BASEMAPS.map(item => (
        <button
          key={item.id}
          type="button"
          onClick={() => onBasemapChange(item.id)}
          aria-pressed={basemap === item.id}
          className={`overflow-hidden rounded-lg border text-left transition ${
            basemap === item.id
              ? 'border-[#9be37b] bg-[#083526]'
              : 'border-[#104c39] bg-[#031a14] hover:bg-[#0a3327]'
          }`}
        >
          <div className="h-16 w-full overflow-hidden bg-[#123b2c]">
            <img src={item.preview} alt="" className="h-full w-full object-cover" loading="lazy" />
          </div>
          <div className="flex min-h-9 items-center justify-between gap-1 px-2 py-2 text-xs font-semibold text-white">
            <span className="flex min-w-0 items-center gap-1.5">
              <Map size={14} className="shrink-0" />
              <span className="truncate">{item.name}</span>
            </span>
            {basemap === item.id && <Check size={15} className="shrink-0 text-[#9be37b]" />}
          </div>
        </button>
      ))}
    </div>
  );
}
