
import { useEffect, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { api } from '../../../api';

const viewOptions = ['District', 'Tehsil', 'Mauza'];
const layerDataCache = new Map();
const FILTER_PAGE_SIZE = 200;

function nameField(fields = [], kind) {
  const normalizedKind = kind.toLowerCase();

  return (
    fields.find(field => field.trim().toLowerCase() === 'name') ||
    fields.find(field => field.trim().toLowerCase() === normalizedKind) ||
    fields.find(field => field.toLowerCase().includes(normalizedKind)) ||
    fields.find(field => /name/i.test(field))
  );
}

function normalize(value) {
  return String(value ?? '').trim().toLowerCase();
}

function loadLayerData(layer) {
  const cacheKey = `${layer.id}:${layer.version ?? ''}:${layer.updated_at ?? ''}`;
  const cached = layerDataCache.get(cacheKey);
  if (cached) return cached;

  const request = (async () => {
    const firstPage = await api.attributes(layer.id, 1, FILTER_PAGE_SIZE);
    const rows = [...(firstPage.rows || [])];

    for (let startPage = 2; startPage <= (firstPage.total_pages || 1); startPage += 4) {
      const pageNumbers = Array.from(
        { length: Math.min(4, firstPage.total_pages - startPage + 1) },
        (_, index) => startPage + index
      );
      const pages = await Promise.all(
        pageNumbers.map(page =>
          api.attributes(layer.id, page, FILTER_PAGE_SIZE)
        )
      );
      pages.forEach(page => rows.push(...(page.rows || [])));
    }

    return {
      fields: firstPage.fields || [],
      rows,
    };
  })();

  layerDataCache.set(cacheKey, request);
  request.catch(() => {
    if (layerDataCache.get(cacheKey) === request) {
      layerDataCache.delete(cacheKey);
    }
  });
  return request;
}

async function loadLayerNames(layer, kind) {
  const data = await loadLayerData(layer);
  const field = nameField(data.fields, kind);

  if (!field) throw new Error(`${kind} name field was not found.`);

  return [...new Set(
    data.rows
      .map(row => row[field])
      .filter(value => value != null && String(value).trim())
      .map(value => String(value).trim())
  )].sort((a, b) => a.localeCompare(b));
}

function FilterDropdown({
  id,
  label,
  translation,
  options,
  selected,
  multiple = true,
  loading = false,
  disabled = false,
  emptyMessage,
  open,
  onToggle,
  onSelect,
}) {
  const selectedLabel = selected.length === 0
    ? 'Select'
    : selected.length === 1
      ? selected[0]
      : `${selected.length} selected`;

  return (
    <div className="relative w-[132px] shrink-0 max-[1100px]:w-auto max-[1100px]:min-w-0 max-[1100px]:flex-1 max-sm:w-[calc(50%-0.375rem)] max-sm:shrink-0">
      <button
        type="button"
        className="flex h-[43px] w-full items-center justify-between rounded-lg border border-slate-300 bg-white px-2.5 text-left text-slate-700 shadow-sm outline-none transition hover:border-emerald-500 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 disabled:cursor-not-allowed disabled:opacity-70"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        disabled={disabled}
        onClick={onToggle}
      >
        <span className="min-w-0">
          <span className="block truncate text-[9px] leading-3 text-slate-500">
            {label} — {translation}
          </span>
          <span className="block truncate text-xs font-semibold leading-4 text-slate-800">
            {loading ? 'Loading...' : selectedLabel}
          </span>
        </span>

        <ChevronDown size={14} className="ml-1 shrink-0 text-slate-500" />
      </button>

      {open && (
        <div
          id={`${id}-options`}
          className="absolute left-0 top-[47px] z-50 max-h-60 w-full min-w-[164px] overflow-y-auto rounded-md border border-slate-200 bg-white p-1.5 text-sm text-slate-700 shadow-xl"
          role="group"
          aria-label={`${label} options`}
        >
          {loading ? (
            <p className="px-2 py-2 text-xs text-slate-500">
              Loading options...
            </p>
          ) : options.length ? (
            options.map(option => {
              const isSelected = selected.includes(option);

              return (
                <button
                  type="button"
                  key={option}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-emerald-50"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => onSelect(option, multiple)}
                >
                  <span
                    className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[3px] border ${
                      isSelected
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-400 bg-white'
                    }`}
                  >
                    {isSelected && <Check size={11} strokeWidth={3} />}
                  </span>

                  <span className="truncate">{option}</span>
                </button>
              );
            })
          ) : (
            <p className="px-2 py-2 text-xs text-slate-500">
              {emptyMessage || 'No options available.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default function LandFilters({
  layers,
  selectedDistricts,
  districtBoundaryReady,
  tehsilBoundaryReady,
  onSelectionChange,
  onTehsilSelectionChange,
  onMauzaSelectionChange,
}) {
  const [districts, setDistricts] = useState([]);
  const [tehsils, setTehsils] = useState([]);
  const [mauzas, setMauzas] = useState([]);
  const [loadingKey, setLoadingKey] = useState('');
  const [error, setError] = useState('');
  const [openDropdown, setOpenDropdown] = useState('');
  const [selectedTehsils, setSelectedTehsils] = useState([]);
  const [selectedMauzas, setSelectedMauzas] = useState([]);
  const [viewBy, setViewBy] = useState([]);

  const districtLayers = layers.filter(layer =>
    /district/i.test(layer.name)
  );

  const tehsilLayers = layers.filter(layer =>
    /tehsil/i.test(layer.name)
  );

  const mauzaLayers = layers.filter(layer =>
    /mauza/i.test(layer.name)
  );
  const districtLayerKey = JSON.stringify(districtLayers.map(layer => layer.id));
  const tehsilLayerKey = JSON.stringify(tehsilLayers.map(layer => [
    layer.id,
    layer.relationship?.parent_layer_id,
    layer.relationship?.parent_field,
    layer.relationship?.child_field,
  ]));
  const mauzaLayerKey = JSON.stringify(mauzaLayers.map(layer => [
    layer.id,
    layer.relationship?.parent_layer_id,
    layer.relationship?.parent_field,
    layer.relationship?.child_field,
  ]));

  // Load District names from the District attribute table.
  useEffect(() => {
    if (!districtLayers.length) {
      setDistricts([]);
      return undefined;
    }

    let active = true;

    async function loadDistricts() {
      try {
        setLoadingKey('district');
        setError('');

        const namesByLayer = await Promise.all(
          districtLayers.map(layer => loadLayerNames(layer, 'district'))
        );
        const names = [...new Set(namesByLayer.flat())]
          .sort((a, b) => a.localeCompare(b));

        if (active) setDistricts(names);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoadingKey('');
      }
    }

    loadDistricts();

    return () => {
      active = false;
    };
  }, [districtLayerKey]);

  // Load only Tehsils belonging to the selected Districts.
  useEffect(() => {
    let active = true;

    async function loadRelatedTehsils() {
      setTehsils([]);
      setSelectedTehsils([]);

      if (!selectedDistricts.length) {
        setError('');
        return;
      }

      if (!districtLayers.length || !tehsilLayers.length) {
        setError('District or Tehsil layer was not found.');
        return;
      }

      try {
        setLoadingKey('tehsil');
        setError('');

        const namesByLayer = await Promise.all(tehsilLayers.map(async layer => {
          const relationship = layer.relationship || {};
          const parentLayer = districtLayers.find(
            item => String(item.id) === String(relationship.parent_layer_id)
          );
          const { parent_field: parentField, child_field: childField } = relationship;

          if (!parentLayer || !parentField || !childField) {
            throw new Error(
              `Please configure the Tehsil relationship for ${layer.name} with a District layer in Layer Settings.`
            );
          }

          const [districtData, tehsilData] = await Promise.all([
            loadLayerData(parentLayer),
            loadLayerData(layer),
          ]);
          const districtNameField = nameField(districtData.fields, 'district');
          const tehsilNameField = nameField(tehsilData.fields, 'tehsil');

          if (
            !districtNameField ||
            !tehsilNameField ||
            !districtData.fields.includes(parentField) ||
            !tehsilData.fields.includes(childField)
          ) {
            throw new Error(
              'A required relationship or name field was not found in the attribute tables.'
            );
          }

          const selectedDistrictIds = new Set(
            districtData.rows
              .filter(row =>
                selectedDistricts.some(
                  name => normalize(name) === normalize(row[districtNameField])
                )
              )
              .map(row => normalize(row[parentField]))
              .filter(Boolean)
          );

          return tehsilData.rows
            .filter(row => selectedDistrictIds.has(normalize(row[childField])))
            .map(row => row[tehsilNameField])
            .filter(value => value != null && String(value).trim())
            .map(value => String(value).trim());
        }));

        if (!active) return;

        const uniqueTehsils = [...new Set(namesByLayer.flat())]
          .sort((a, b) => a.localeCompare(b));

        if (active) {
          setTehsils(uniqueTehsils);
        }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoadingKey('');
      }
    }

    loadRelatedTehsils();

    return () => {
      active = false;
    };
  }, [
    selectedDistricts,
    districtLayerKey,
    tehsilLayerKey,
  ]);

  // Load Mauzas only when their parent Tehsil has been selected.
  useEffect(() => {
    let active = true;

    async function loadRelatedMauzas() {
      setMauzas([]);
      setSelectedMauzas([]);

      if (!selectedDistricts.length || !selectedTehsils.length) {
        setError('');
        return;
      }

      if (!tehsilLayers.length || !mauzaLayers.length) {
        setError('Tehsil or Mauza layer was not found.');
        return;
      }

      try {
        setLoadingKey('mauza');
        setError('');

        const namesByLayer = await Promise.all(mauzaLayers.map(async layer => {
          const relationship = layer.relationship || {};
          const parentLayer = tehsilLayers.find(
            item => String(item.id) === String(relationship.parent_layer_id)
          );
          const { parent_field: parentField, child_field: childField } = relationship;

          if (!parentLayer || !parentField || !childField) {
            throw new Error(
              `Please configure the Mauza relationship for ${layer.name} with a Tehsil layer in Layer Settings.`
            );
          }

          const [tehsilData, mauzaData] = await Promise.all([
            loadLayerData(parentLayer),
            loadLayerData(layer),
          ]);
          const tehsilNameField = nameField(tehsilData.fields, 'tehsil');
          const mauzaNameField = nameField(mauzaData.fields, 'mauza');

          if (
            !tehsilNameField ||
            !mauzaNameField ||
            !tehsilData.fields.includes(parentField) ||
            !mauzaData.fields.includes(childField)
          ) {
            throw new Error(
              'A required Tehsil name or Mauza relationship field was not found in the attribute tables.'
            );
          }

          const selectedTehsilIds = new Set(
            tehsilData.rows
              .filter(row =>
                selectedTehsils.some(
                  name => normalize(name) === normalize(row[tehsilNameField])
                )
              )
              .map(row => normalize(row[parentField]))
              .filter(Boolean)
          );

          return mauzaData.rows
            .filter(row => selectedTehsilIds.has(normalize(row[childField])))
            .map(row => row[mauzaNameField])
            .filter(value => value != null && String(value).trim())
            .map(value => String(value).trim());
        }));

        if (!active) return;

        if (active) {
          setMauzas([...new Set(namesByLayer.flat())].sort((a, b) => a.localeCompare(b)));
        }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoadingKey('');
      }
    }

    loadRelatedMauzas();

    return () => {
      active = false;
    };
  }, [
    selectedDistricts,
    selectedTehsils,
    districtLayerKey,
    tehsilLayerKey,
    mauzaLayerKey,
  ]);

  function toggleOption(option, multiple, selected, setSelected) {
    if (!multiple) {
      setSelected([option]);
      setOpenDropdown('');
      return;
    }

    const updated = selected.includes(option)
      ? selected.filter(value => value !== option)
      : [...selected, option];

    setSelected(updated);
  }

  function updateDistrict(option) {
    const updated = selectedDistricts.includes(option)
      ? selectedDistricts.filter(value => value !== option)
      : [...selectedDistricts, option];

    setTehsils([]);
    setMauzas([]);
    setSelectedTehsils([]);
    setSelectedMauzas([]);
    onTehsilSelectionChange?.([]);
    onMauzaSelectionChange?.([]);
    onSelectionChange(updated);
  }
  function updateTehsil(option) {
    const updated = selectedTehsils.includes(option)
      ? selectedTehsils.filter(value => value !== option)
      : [...selectedTehsils, option];

    setSelectedTehsils(updated);
    setSelectedMauzas([]);
    onTehsilSelectionChange?.(updated);
    onMauzaSelectionChange?.([]);
  }

  function updateMauza(option) {
    const updated = selectedMauzas.includes(option)
      ? selectedMauzas.filter(value => value !== option)
      : [...selectedMauzas, option];

    setSelectedMauzas(updated);
    onMauzaSelectionChange?.(updated);
  }

  async function openFilter(key) {
    const nextOpen = openDropdown === key ? '' : key;
    setOpenDropdown(nextOpen);

    if (!nextOpen) setError('');
  }

  return (
    <div className="flex items-center gap-2 rounded-xl bg-[#064536]/95 p-2 shadow-xl ring-1 ring-white/15 max-[1100px]:w-full max-[1100px]:flex-wrap max-[1100px]:gap-1.5 max-[1100px]:p-1.5 max-sm:w-[min(100%,520px)] max-sm:flex-wrap">
      <FilterDropdown
        id="land-district"
        label="District"
        translation="ضلع"
        options={districts}
        selected={selectedDistricts}
        loading={loadingKey === 'district' || !districtBoundaryReady}
        disabled={!districtBoundaryReady}
        open={openDropdown === 'district'}
        onToggle={() => openFilter('district')}
        onSelect={updateDistrict}
        emptyMessage={error || 'No districts available.'}
      />

      <FilterDropdown
        id="land-tehsil"
        label="Tehsil"
        translation="تحصیل"
        options={tehsils}
        selected={selectedTehsils}
        loading={loadingKey === 'tehsil' || !tehsilBoundaryReady}
        disabled={
          !selectedDistricts.length ||
          !tehsilBoundaryReady ||
          loadingKey === 'tehsil'
        }
        open={openDropdown === 'tehsil'}
        onToggle={() => openFilter('tehsil')}
        onSelect={updateTehsil}
        emptyMessage={
          selectedDistricts.length
            ? error || 'No Tehsils found for this District.'
            : 'Select a District first.'
        }
      />

      <FilterDropdown
        id="land-mauza"
        label="Mauza"
        translation="موضع"
        options={mauzas}
        selected={selectedMauzas}
        loading={loadingKey === 'mauza'}
        disabled={
          !selectedDistricts.length ||
          !selectedTehsils.length ||
          loadingKey === 'mauza'
        }
        open={openDropdown === 'mauza'}
        onToggle={() => openFilter('mauza')}
        onSelect={updateMauza}
        emptyMessage={
          !selectedDistricts.length
            ? 'Select a District first.'
            : !selectedTehsils.length
              ? 'Select a Tehsil first.'
              : error || 'No Mauzas found for this Tehsil.'
        }
      />

      <FilterDropdown
        id="land-view-by"
        label="View By"
        translation="انتخاب کریں"
        options={viewOptions}
        selected={viewBy}
        multiple={false}
        open={openDropdown === 'viewBy'}
        onToggle={() => openFilter('viewBy')}
        onSelect={option =>
          toggleOption(option, false, viewBy, setViewBy)
        }
      />
    </div>
  );
}
