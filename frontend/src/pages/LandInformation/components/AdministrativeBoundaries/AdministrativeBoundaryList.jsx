import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Grid2X2,
  Palette,
} from 'lucide-react';

const ADMIN_BOUNDARY_NAME =
  /district|tehsil|mauza|khasra|possession|awarded|boundary|cadastral/i;

function isAdministrativeBoundary(layer) {
  return layer.land_information?.show_in_administrative_boundary ??
    ADMIN_BOUNDARY_NAME.test(layer.name);
}

function boundaryName(layer) {
  const name = layer.land_information?.display_name || layer.name;
  return /boundary|land$/i.test(name) ? name : `${name} Boundary`;
}

function boundaryColor(layer) {
  return layer.land_information?.boundary_color ||
    layer.style?.color ||
    (/district/i.test(layer.name)
      ? '#d99000'
      : /tehsil/i.test(layer.name)
        ? '#087f68'
        : '#2563eb');
}

function BoundaryRow({
  layer,
  selectedNames = [],
  onChange,
  onOpenAttributes,
}) {
  const [expanded, setExpanded] = useState(false);
  const color = boundaryColor(layer);
  const opacity = Math.round((layer.style?.layer_opacity ?? 1) * 100);
  const name = boundaryName(layer);

  function updateColor(value) {
    onChange(layer.id, {
      style: { ...layer.style, color: value },
      land_information: {
        ...layer.land_information,
        boundary_color: value,
      },
    });
  }

  function updateOpacity(value) {
    onChange(layer.id, {
      style: {
        ...layer.style,
        layer_opacity: Number(value) / 100,
      },
    });
  }

  return (
    <div className="border-b border-emerald-900/70 px-2.5 py-2 last:border-b-0">
      <div className="flex min-h-8 items-center gap-2">
        <input
          type="checkbox"
          className="h-4 w-4 shrink-0 accent-[#9fe47b]"
          aria-label={`Show ${name} on map`}
          checked={Boolean(layer.is_visible)}
          onChange={event =>
            onChange(layer.id, { is_visible: event.target.checked })
          }
        />
        <label
          className="grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded border border-white/30"
          style={{ backgroundColor: color }}
          title={`Change ${name} color`}
        >
          <input
            type="color"
            className="h-5 w-5 cursor-pointer opacity-0"
            value={color}
            aria-label={`Change ${name} color`}
            onChange={event => updateColor(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-slate-100 hover:text-emerald-200"
          title={`Open ${name} attributes`}
          onClick={() => onOpenAttributes(layer.id)}
        >
          {name}
        </button>
        <button
          type="button"
          className="grid h-7 w-7 shrink-0 place-items-center rounded text-emerald-100/80 hover:bg-emerald-800"
          aria-label={`Open ${name} attributes`}
          title="Open attribute table"
          onClick={() => onOpenAttributes(layer.id)}
        >
          <Grid2X2 size={16} />
        </button>
        <button
          type="button"
          className="grid h-7 w-7 shrink-0 place-items-center rounded text-emerald-100/80 hover:bg-emerald-800"
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${name} legend`}
          aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}
        >
          {expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
        </button>
      </div>

      <div className="ml-6 mt-1 flex items-center gap-2">
        <input
          type="range"
          min="0"
          max="100"
          value={opacity}
          aria-label={`${name} opacity`}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[#9fe47b]"
          onChange={event => updateOpacity(event.target.value)}
        />
        <span className="w-9 text-right text-[10px] font-semibold text-emerald-100/75">
          {opacity}%
        </span>
      </div>

      {expanded && (
        <div className="ml-6 mt-2 rounded-md border border-emerald-800 bg-[#031f19] p-2.5 text-[11px]">
          <div className="mb-1.5 flex items-center gap-2 font-semibold text-emerald-100">
            <Palette size={13} />
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
            {name}
          </div>
          <p className="text-emerald-50/75">
            Total: {Number(layer.feature_count || 0).toLocaleString()}
          </p>
          {selectedNames.length > 0 && (
            <p className="mt-1 truncate text-emerald-50/75" title={selectedNames.join(', ')}>
              Selected: {selectedNames.join(', ')}
            </p>
          )}
          {layer.land_information?.verification_field ? (
            <p className="mt-1 text-emerald-50/60">
              Status: {layer.land_information.verification_field}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default function AdministrativeBoundaryList({
  layers,
  loading,
  expanded,
  onToggleExpanded,
  verificationStatus,
  onVerificationStatusChange,
  selectedNamesByLayer,
  onLayerChange,
  onOpenAttributes,
}) {
  const boundaryLayers = useMemo(
    () => layers
      .filter(isAdministrativeBoundary)
      .sort((a, b) => {
        const orderA = a.land_information?.filter_order ?? 100;
        const orderB = b.land_information?.filter_order ?? 100;
        return orderA - orderB || a.name.localeCompare(b.name);
      }),
    [layers]
  );
  const canFilterStatus = boundaryLayers.some(
    layer => layer.land_information?.verification_field
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      <div className="mb-3 rounded-lg border border-emerald-800 bg-[#031f19] p-3">
        <p className="mb-2 text-[11px] leading-4 text-emerald-50/85">
          Choose a data status for configured cadastral boundaries.
        </p>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Data verification status">
          {[
            { id: 'verified', label: 'Verified' },
            { id: 'unverified', label: 'Unverified' },
          ].map(option => (
            <button
              key={option.id}
              type="button"
              className={`rounded-md border px-2 py-2 text-xs font-bold transition ${
                verificationStatus === option.id
                  ? 'border-emerald-400 bg-emerald-600 text-white'
                  : 'border-emerald-900 bg-[#062d24] text-emerald-100/70 hover:bg-emerald-900'
              }`}
              aria-pressed={verificationStatus === option.id}
              onClick={() => onVerificationStatusChange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        {!canFilterStatus && (
          <p className="mt-2 text-[10px] leading-4 text-emerald-100/55">
            Choose a verification field in Layer Settings to filter by status.
          </p>
        )}
      </div>

      <section className="overflow-hidden rounded-lg border border-emerald-800">
        <button
          type="button"
          className="flex min-h-[42px] w-full items-center justify-between bg-[#07382c] px-3 text-left text-xs font-bold"
          aria-expanded={expanded}
          onClick={onToggleExpanded}
        >
          <span>Administrative Boundaries</span>
          {expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
        </button>

        {expanded && (
          <div>
            {loading ? (
              <p className="px-3 py-4 text-xs text-emerald-100/70">
                Loading boundaries...
              </p>
            ) : boundaryLayers.length ? (
              boundaryLayers.map(layer => (
                <BoundaryRow
                  key={layer.id}
                  layer={layer}
                  selectedNames={selectedNamesByLayer?.[layer.id] || []}
                  onChange={onLayerChange}
                  onOpenAttributes={onOpenAttributes}
                />
              ))
            ) : (
              <p className="px-3 py-4 text-xs leading-5 text-emerald-100/65">
                No boundary layers are configured. Enable Show in Administrative
                Boundaries in a layer&apos;s Land Information settings.
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
