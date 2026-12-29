import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Grid2X2,
  Palette,
} from 'lucide-react';
import {
  administrativeLevel,
  matchesVerificationStatus,
  rudaTableName,
} from '../AdministrativeBoundaries/boundaryStatus';

const ADMIN_BOUNDARY_NAME =
  /district|tehsil|mauza|khasra|kharsa|possession|awarded|boundary|cadastral/i;

function isAdministrativeBoundary(layer) {
  return layer.land_information?.show_in_administrative_boundary ??
    ADMIN_BOUNDARY_NAME.test(
      `${layer.name} ${layer.table_name || ''} ${layer.land_information?.display_name || ''}`
    );
}

function boundaryName(layer) {
  const name = layer.land_information?.display_name || layer.name;
  return /boundary|land$/i.test(name) ? name : `${name} Boundary`;
}

function boundaryColor(layer) {
  if (administrativeLevel(layer) === 'Khasra') {
    return rudaTableName(layer) ? '#dc2626' : '#16a34a';
  }
  return layer.land_information?.boundary_color ||
    (/district/i.test(layer.name)
      ? '#d99000'
      : /tehsil/i.test(layer.name)
        ? '#1d4ed8'
        : layer.style?.color || '#2563eb');
}

function BoundaryGroupRow({
  group,
  onChange,
  onOpenAttributes,
  verificationStatus,
}) {
  const [expanded, setExpanded] = useState(false);
  const { layers, level } = group;
  const rudaTable = rudaTableName(layers[0]);
  const rudaLabel = {
    ruda_mauza: 'RUDA Mauza Boundary',
    ruda_kharsa: 'RUDA Kharsa Boundary',
    ruda_khasra: 'RUDA Khasra Boundary',
  }[rudaTable];
  const name = rudaLabel || (level ? `${level} Boundary` : boundaryName(layers[0]));
  const color = boundaryColor(layers[0]);
  const opacity = Math.round(
    layers.reduce((sum, layer) => sum + (layer.style?.layer_opacity ?? 1), 0) /
      layers.length * 100
  );
  const allVisible = layers.every(layer => layer.is_visible);
  const selectedNames = [...new Set(layers.flatMap(layer =>
    group.selectedNamesByLayer?.[layer.id] || []
  ))];
  const featureCount = layers.reduce(
    (sum, layer) => sum + Number(layer.feature_count || 0),
    0
  );
  const verificationFields = [...new Set(layers
    .map(layer => layer.land_information?.verification_field)
    .filter(Boolean))];

  function updateColor(value) {
    layers.forEach(layer => {
      onChange(layer.id, {
        style: { ...layer.style, color: value },
        land_information: {
          ...layer.land_information,
          boundary_color: value,
        },
      });
    });
  }

  function updateOpacity(value) {
    layers.forEach(layer => {
      onChange(layer.id, {
        style: {
          ...layer.style,
          layer_opacity: Number(value) / 100,
        },
      });
    });
  }

  function updateVisibility(visible) {
    layers.forEach(layer => {
      onChange(layer.id, { is_visible: visible });
    });
  }

  return (
    <div className="border-b border-emerald-900/70 px-2.5 py-2 last:border-b-0">
      <div className="flex min-h-8 items-center gap-2">
        <input
          type="checkbox"
          className="h-4 w-4 shrink-0 accent-[#9fe47b]"
          aria-label={`Show ${name} on map`}
          checked={allVisible}
          onChange={event => updateVisibility(event.target.checked)}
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
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-100" title={name}>
          {name}
          {layers.length > 1 && (
            <span className="ml-1.5 text-[10px] font-normal text-emerald-100/60">
              {layers.length} layers
            </span>
          )}
        </span>
        <button
          type="button"
          className="grid h-7 w-7 shrink-0 place-items-center rounded text-emerald-100/80 hover:bg-emerald-800"
          aria-label={`Open ${name} attribute table`}
          title="Open attribute table"
          onClick={() => onOpenAttributes(layers[0].id)}
        >
          <Grid2X2 size={15} />
        </button>
        <button
          type="button"
          className="grid h-7 w-7 shrink-0 place-items-center rounded text-emerald-100/80 hover:bg-emerald-800"
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${name} details`}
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
            Total: {featureCount.toLocaleString()}
          </p>
          {selectedNames.length > 0 && (
            <p className="mt-1 truncate text-emerald-50/75" title={selectedNames.join(', ')}>
              Selected: {selectedNames.join(', ')}
            </p>
          )}
          {verificationFields.length > 0 && (
            <p className="mt-1 text-emerald-50/60">
              Status: {verificationFields.join(', ')}
            </p>
          )}
          <div className="mt-2 space-y-1 border-t border-emerald-900 pt-2">
            {layers.map(layer => (
              <div key={layer.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 shrink-0 accent-[#9fe47b]"
                  aria-label={`Show ${layer.name} on map`}
                  checked={Boolean(layer.is_visible)}
                  onChange={event =>
                    onChange(layer.id, { is_visible: event.target.checked })
                  }
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-emerald-50/80 hover:text-emerald-200"
                  title={`Open ${layer.name} attributes`}
                  onClick={() => onOpenAttributes(layer.id)}
                >
                  {layer.name}
                </button>
                <span className="shrink-0 text-emerald-100/60">
                  {Number(layer.feature_count || 0).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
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
  const boundaryGroups = useMemo(() => {
    const groups = new Map();
    layers
      .filter(isAdministrativeBoundary)
      .filter(layer => matchesVerificationStatus(layer, verificationStatus))
      .forEach(layer => {
        const level = administrativeLevel(layer);
        const key = level ? `level:${level.toLowerCase()}` : `layer:${layer.id}`;
        if (!groups.has(key)) {
          groups.set(key, {
            key,
            level,
            layers: [],
            selectedNamesByLayer,
          });
        }
        groups.get(key).layers.push(layer);
      });

    const priority = { district: 0, tehsil: 1, mauza: 2, khasra: 3 };
    return [...groups.values()].sort((a, b) => {
      const priorityDifference =
        (priority[a.level?.toLowerCase()] ?? 4) -
        (priority[b.level?.toLowerCase()] ?? 4);
      if (priorityDifference) return priorityDifference;

      const orderA = Math.min(...a.layers.map(layer =>
        layer.land_information?.filter_order ?? 100
      ));
      const orderB = Math.min(...b.layers.map(layer =>
        layer.land_information?.filter_order ?? 100
      ));
      return orderA - orderB || a.layers[0].name.localeCompare(b.layers[0].name);
    });
  }, [layers, selectedNamesByLayer, verificationStatus]);
  const missingRudaTables = ['ruda_mauza', 'ruda_kharsa'].filter(tableName =>
    !layers.some(layer => rudaTableName(layer) === tableName)
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      <div className="mt-3 rounded-md border border-[#13593f] bg-[#031a14] p-3 shadow-md">
        <div className="mb-2.5">
          <p className="mt-1 text-[10px] leading-4 text-white/80">
            * Select the Data Status to use for cadastral filters and layers in the map.
          </p>
        </div>
        <div
          className="grid grid-cols-2 gap-2 rounded-md bg-[#06291f] p-1.5"
          role="group"
          aria-label="Data verification status"
        >
          {[
            { id: 'verified', label: 'Verified' },
            { id: 'unverified', label: 'Unverified' },
          ].map(option => (
            <button
              key={option.id}
              type="button"
              className={`flex h-8 items-center justify-center rounded-md border px-2 text-[11px] font-semibold transition ${
                verificationStatus.includes(option.id)
                  ? option.id === 'unverified'
                    ? 'border-red-400 bg-red-600 text-white shadow-sm'
                    : 'border-emerald-400 bg-emerald-600 text-white shadow-sm'
                  : 'border-[#13593f] bg-[#031a14] text-white/65 hover:bg-[#0a3327] hover:text-white'
              }`}
              aria-pressed={verificationStatus.includes(option.id)}
              onClick={() => onVerificationStatusChange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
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
            ) : boundaryGroups.length ? (
              <>
                {boundaryGroups.map(group => (
                  <BoundaryGroupRow
                    key={group.key}
                    group={group}
                    onChange={onLayerChange}
                    onOpenAttributes={onOpenAttributes}
                    verificationStatus={verificationStatus}
                  />
                ))}
                {verificationStatus.includes('unverified') && missingRudaTables.length > 0 && (
                  <p className="px-3 py-3 text-[11px] leading-4 text-amber-100/75" role="status">
                    Not added yet: {missingRudaTables.join(', ')}.
                  </p>
                )}
              </>
            ) : (
              <p className="px-3 py-4 text-xs leading-5 text-emerald-100/65">
                {verificationStatus.includes('unverified')
                  ? `Not added yet: ${missingRudaTables.join(', ')}.`
                  : 'No boundary layers are configured. Enable Show in Administrative Boundaries in a layer\'s Land Information settings.'}
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
