
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Palette,
  Replace,
  Save,
  Trash2,
  X,
  Tags,
  Table2,
  Database,
  Eye,
  Map,
} from 'lucide-react';
import { api } from '../api';
import { CATEGORY_PALETTE, styleMode } from '../symbology';

const TABS = [
  { id: 'labels', name: 'Labels', icon: Tags },
  { id: 'attributes', name: 'Attributes', icon: Table2 },
  { id: 'relationship', name: 'Relationship', icon: Database },
  { id: 'land-information', name: 'Land Information', icon: Map },
  { id: 'appearance', name: 'Style', icon: Palette },
  { id: 'data', name: 'Data', icon: Database },
];

function FieldPicker({ names = [], selected = [], onChange, emptyText }) {
  const allSelected =
    names.length > 0 && names.every(name => selected.includes(name));

  const toggle = name =>
    onChange(
      selected.includes(name)
        ? selected.filter(v => v !== name)
        : names.filter(v => v === name || selected.includes(v))
    );

  return (
    <div className="field-picker">
      <div className="field-picker-toolbar">
        <span>{selected.length} / {names.length} selected</span>
        <button
          type="button"
          onClick={() => onChange(allSelected ? [] : [...names])}
        >
          {allSelected ? 'Clear all' : 'Select all'}
        </button>
      </div>

      {names.length === 0 ? (
        <span>{emptyText || 'No fields available'}</span>
      ) : (
        <div className="field-picker-list">
          {names.map(name => (
            <label key={name} className="field-pick-row">
              <input
                type="checkbox"
                checked={selected.includes(name)}
                onChange={() => toggle(name)}
              />
              <span title={name}>{name}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export default function LayerSettings({
  layer,
  layers = [],
  onClose,
  onUpdated,
  onDeleted,
  onZoom,
  notify,
}) {
  const isRaster = layer.geometry_type === 'Raster';
  const published = !!layer.publication?.kind;

  const [draft, setDraft] = useState({});
  const [tab, setTab] = useState(isRaster ? 'appearance' : 'labels');
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [categoryMessage, setCategoryMessage] = useState('');
  const [categoryCandidates, setCategoryCandidates] = useState([]);
  const [categorySearch, setCategorySearch] = useState('');
  const [manualCategory, setManualCategory] = useState('');
  const categoryRequestRef = useRef(0);

  useEffect(() => {
    categoryRequestRef.current += 1;
    setCategoryLoading(false);
    setCategoryMessage('');
    setManualCategory('');
    setCategoryCandidates([]);
    setCategorySearch('');
    setDraft({
      name: layer.name,
      group: layer.group,
      is_visible: layer.is_visible,
      show_labels: layer.show_labels,
      show_popup: layer.show_popup,
      show_attributes: layer.show_attributes ?? true,
      attribute_fields: [...(layer.attribute_fields || [])],
      popup_fields: [...(layer.popup_fields || [])],
      label_field: layer.label_field || '',
      label_min_zoom: layer.label_min_zoom ?? 10,
      label_size: layer.label_size ?? 12,

      style: {
        color: layer.style?.color || '#2563eb',
        render_mode: styleMode(layer),
        fill_opacity: layer.style?.fill_opacity ?? 0.3,
        line_width: layer.style?.line_width ?? 3,
        point_radius: layer.style?.point_radius ?? 6,
        raster_opacity: layer.style?.raster_opacity ?? 1,
        categorized: layer.style?.categorized ?? null,
      },

      relationship: {
        parent_layer_id: layer.relationship?.parent_layer_id || '',
        parent_field: layer.relationship?.parent_field || '',
        child_field: layer.relationship?.child_field || '',
      },
      land_information: {
        enabled: layer.land_information?.enabled ?? false,
        display_name: layer.land_information?.display_name || layer.name,
        name_field: layer.land_information?.name_field || layer.label_field || '',
        show_filter: layer.land_information?.show_filter ?? true,
        show_boundary: layer.land_information?.show_boundary ?? true,
        filter_order: layer.land_information?.filter_order ?? 1,
        show_in_administrative_boundary:
          layer.land_information?.show_in_administrative_boundary ??
          /district|tehsil|mauza|khasra|possession|awarded/i.test(layer.name),
        boundary_color:
          layer.land_information?.boundary_color || layer.style?.color || '#2563eb',
        verification_field: layer.land_information?.verification_field || '',
        verified_value: layer.land_information?.verified_value || 'Verified',
        unverified_value: layer.land_information?.unverified_value || 'Unverified',
      },
    });
  }, [layer]);

  useEffect(() => {
    setTab(isRaster ? 'appearance' : 'labels');
  }, [layer.id, isRaster]);

  const edit = (key, value) =>
    setDraft(d => ({ ...d, [key]: value }));

  const editStyle = (key, value) =>
    setDraft(d => ({
      ...d,
      style: { ...d.style, [key]: value },
    }));

  // Categories are based on *source attribute* values. They are not restricted
  // by which fields happen to be enabled in the attribute table/popup.
  const categorized = draft.style?.categorized;
  const renderMode = draft.style?.render_mode || 'single';
  const isIdentifierField = /(^|[_\s])(gid|fid|oid|id|uuid|objectid|khasra_no|cnic|nic)([_\s]|$)/i.test(categorized?.field || '');
  const selectedCategoryValues = new Set((categorized?.categories || []).map(item => item.value));
  const categoryCandidatesShown = categoryCandidates.filter(item =>
    item.value.toLocaleLowerCase().includes(categorySearch.trim().toLocaleLowerCase())
  );
  const changeSymbologyMode = mode => {
    categoryRequestRef.current += 1;
    setCategoryLoading(false);
    setCategoryMessage('');
    setCategoryCandidates([]);
    setDraft(current => {
      const previous = current.style?.categorized;
      const validExisting = previous?.field && previous?.categories?.length;
      return { ...current, style: {
        ...current.style,
        render_mode: mode,
        categorized: mode === 'categorized'
          ? (previous || { field: '', categories: [], default_color: '#9ca3af' })
          : (validExisting ? previous : null),
      } };
    });
  };
  const changeCategoryField = field => {
    categoryRequestRef.current += 1;
    setCategoryLoading(false);
    setCategoryMessage('');
    setCategoryCandidates([]);
    setCategorySearch('');
    editStyle('categorized', { field, categories: [], default_color: '#9ca3af' });
  };
  const generateCategories = async () => {
    const field = categorized?.field;
    if (!field) return;
    const requestId = ++categoryRequestRef.current;
    setCategoryLoading(true);
    setCategoryMessage('');
    setCategoryCandidates([]);
    try {
      const response = await api.fieldValues(layer.id, field);
      if (requestId !== categoryRequestRef.current) return;
      const values = (response?.values || []).map(entry => ({
        value: String(entry.value ?? ''), count: entry.count,
      }));
      // Discovery does NOT select values automatically. The user explicitly
      // chooses just the categories that should receive unique colors.
      setCategoryCandidates(values);
      setCategoryMessage(response.truncated
        ? `${values.length} common values loaded (incomplete scan/limit). Choose only meaningful categories or add one manually.`
        : `${values.length} unique values found. Choose only those you want to color; other values stay neutral.`);
    } catch (e) {
      if (requestId === categoryRequestRef.current) setCategoryMessage(`Could not read values: ${e.message}`);
    } finally {
      if (requestId === categoryRequestRef.current) setCategoryLoading(false);
    }
  };
  const toggleCategory = value => setDraft(current => {
    const previous = current.style.categorized;
    const entries = previous?.categories || [];
    const exists = entries.some(entry => entry.value === value);
    if (!exists && entries.length >= 100) return current;
    return { ...current, style: { ...current.style, categorized: {
      ...previous,
      categories: exists ? entries.filter(entry => entry.value !== value) : [
        ...entries, { value, color: CATEGORY_PALETTE[entries.length % CATEGORY_PALETTE.length] },
      ],
    } } };
  });
  const changeCategoryColor = (value, color) => setDraft(current => ({
    ...current, style: { ...current.style, categorized: {
      ...current.style.categorized,
      categories: (current.style.categorized?.categories || []).map(entry =>
        entry.value === value ? { ...entry, color } : entry),
    } },
  }));
  const addManualCategory = () => {
    const value = manualCategory.trim();
    const existing = categorized?.categories || [];
    if (!categorized?.field || existing.some(item => item.value === value) || existing.length >= 100) return;
    setDraft(current => ({ ...current, style: { ...current.style, categorized: {
      ...current.style.categorized,
      categories: [...existing, { value, color: CATEGORY_PALETTE[existing.length % CATEGORY_PALETTE.length] }],
    } } }));
    setManualCategory('');
  };
  const removeCategory = value => editStyle('categorized', {
    ...categorized,
    categories: categorized.categories.filter(entry => entry.value !== value),
  });

  // Available parent layers
  const parentLayers = layers.filter(
    item =>
      String(item.id) !== String(layer.id) &&
      item.geometry_type !== 'Raster'
  );

  const relationship = draft.relationship || {};

  const selectedParent = parentLayers.find(
    item =>
      String(item.id) === String(relationship.parent_layer_id)
  );

  const editRelationship = (key, value) => {
    setDraft(d => ({
      ...d,
      relationship: {
        ...d.relationship,
        [key]: value,
      },
    }));
  };

  const changeParentLayer = value => {
    setDraft(d => ({
      ...d,
      relationship: {
        parent_layer_id: value,
        parent_field: '',
        child_field: '',
      },
    }));
  };

  // Save configuration
  const save = async () => {
    const relation = draft.relationship || {};
    if (draft.style?.render_mode === 'categorized' &&
        (!draft.style.categorized?.field || !draft.style.categorized?.categories?.length)) {
      notify('Choose a symbology field and generate at least one category before saving.', 'error');
      setTab('appearance');
      return;
    }

    if (
      relation.parent_layer_id &&
      (!relation.parent_field || !relation.child_field)
    ) {
      notify(
        'Please select both the parent field and child reference field.',
        'error'
      );
      return;
    }

    const updatedDraft = {
      ...draft,
      relationship: relation.parent_layer_id
        ? {
            ...relation,
            type: 'many-to-one',
          }
        : {},
    };

    setBusy(true);

    try {
      await onUpdated(layer.id, updatedDraft);
      notify('Layer settings and relationship saved.', 'success');
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  // Replace dataset
  const replace = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';

    if (!file) return;

    if (
      !window.confirm(
        `Replace the dataset for "${layer.name}"? Existing configuration will be preserved; incompatible uploads are rejected.`
      )
    ) {
      return;
    }

    setReplacing(true);

    try {
      const fd = new FormData();
      fd.append('file', file);

      const updated = await api.replace(layer.id, fd);

      notify(
        `Replaced ${updated.name} (v${updated.version}).`,
        'success'
      );

      await onUpdated(layer.id, null, true);
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setReplacing(false);
    }
  };

  // Remove layer
  const remove = async () => {
    if (
      !window.confirm(
        `Remove "${layer.name}" from the lab? ${
          published
            ? 'Published server files will be retained for recovery.'
            : 'Its legacy PostGIS table will be deleted.'
        }`
      )
    ) {
      return;
    }

    setBusy(true);

    try {
      await onDeleted(layer.id);
      notify('Layer removed from the catalog.', 'success');
    } catch (e) {
      notify(e.message, 'error');
      setBusy(false);
    }
  };

  return (
    <aside className="settings-panel">

      {/* Header */}
      <div className="settings-heading">
        <div>
          <span className="mini-eyebrow">LAYER INSPECTOR</span>
          <h3>Layer settings</h3>
        </div>

        <button
          className="icon-button"
          aria-label="Close settings"
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </div>

      {/* Layer summary */}
      <div className="layer-summary-strip">
        <strong title={layer.name}>{layer.name}</strong>

        <span>
          {isRaster
            ? 'Raster imagery'
            : `${layer.geometry_type} · ${layer.feature_count.toLocaleString()} records`}
        </span>

        <code>
          {published
            ? `${layer.publication.kind.toUpperCase()}: ${layer.publication.workspace}:${layer.publication.name}`
            : `Legacy PostGIS: public.${layer.table_name || 'pending'}`}
        </code>
      </div>

      {/* Tabs */}
      <div
        className="settings-tabs"
        role="tablist"
        aria-label="Layer configuration sections"
      >
        {TABS.filter(
          item =>
            !isRaster ||
            ['appearance', 'data'].includes(item.id)
        ).map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? 'selected' : ''}
            onClick={() => setTab(item.id)}
          >
            <item.icon size={15} />
            <span>{item.name}</span>
          </button>
        ))}
      </div>

      <div className="settings-scroll" key={tab}>

        {/* LABELS TAB */}
        {!isRaster && tab === 'labels' && (
          <>
            <div className="section-heading">
              <Tags size={17} />
              <strong>Labeling controls</strong>
            </div>

            <p className="settings-help">
              Choose which shapefile attribute should appear as a label on the map.
            </p>

            <label className="switch-line">
              <span>Enable labels</span>
              <input
                type="checkbox"
                checked={!!draft.show_labels}
                onChange={e => edit('show_labels', e.target.checked)}
              />
            </label>

            <div className="settings-field">
              <label>Label attribute column</label>
              <select
                value={draft.label_field || ''}
                onChange={e => edit('label_field', e.target.value)}
              >
                <option value="">Select an attribute</option>
                {(layer.field_names || []).map(name => (
                  <option value={name} key={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="settings-field">
              <label>
                Display labels from zoom{' '}
                <strong>{draft.label_min_zoom ?? 10}</strong>
              </label>

              <input
                type="range"
                min="0"
                max="22"
                step="1"
                value={draft.label_min_zoom ?? 10}
                onChange={e =>
                  edit('label_min_zoom', Number(e.target.value))
                }
              />
            </div>

            <div className="settings-field">
              <label>
                Label font size <strong>{draft.label_size ?? 12}px</strong>
              </label>

              <input
                type="range"
                min="8"
                max="26"
                step="1"
                value={draft.label_size ?? 12}
                onChange={e =>
                  edit('label_size', Number(e.target.value))
                }
              />
            </div>

            <p className="settings-help">
              Zoom 10 is the default. MapLibre automatically hides colliding labels.
            </p>

            <div className="section-separator" />

            <label className="switch-line">
              <span>Show layer on map</span>
              <input
                type="checkbox"
                checked={!!draft.is_visible}
                onChange={e => edit('is_visible', e.target.checked)}
              />
            </label>
          </>
        )}

        {/* ATTRIBUTES TAB */}
        {!isRaster && tab === 'attributes' && (
          <>
            <div className="section-heading">
              <Table2 size={17} />
              <strong>Attribute table</strong>
            </div>

            <p className="settings-help">
              Choose the exact shapefile columns to show when you open the attribute table.
            </p>

            <label className="switch-line">
              <span>Enable attribute table</span>
              <input
                type="checkbox"
                checked={!!draft.show_attributes}
                onChange={e =>
                  edit('show_attributes', e.target.checked)
                }
              />
            </label>

            <FieldPicker
              names={layer.field_names || []}
              selected={draft.attribute_fields || []}
              onChange={v => edit('attribute_fields', v)}
            />

            <div className="section-separator" />

            <div className="section-heading">
              <Eye size={17} />
              <strong>Map popup fields</strong>
            </div>

            <label className="switch-line">
              <span>Enable feature popup</span>
              <input
                type="checkbox"
                checked={!!draft.show_popup}
                onChange={e => edit('show_popup', e.target.checked)}
              />
            </label>

            <p className="settings-help">
              Select the attributes shown when you click a map feature.
            </p>

            <FieldPicker
              names={layer.field_names || []}
              selected={draft.popup_fields || []}
              onChange={v => edit('popup_fields', v)}
            />
          </>
        )}

        {/* RELATIONSHIP TAB - SEPARATE FROM DATA TAB */}
        {!isRaster && tab === 'relationship' && (
          <>
            <div className="section-heading">
              <Database size={17} />
              <strong>Parent-child relationship</strong>
            </div>

            <p className="settings-help">
              Configure how this layer references another published layer.
              This saves relationship metadata only; original GIS attributes remain unchanged.
            </p>

            <div className="settings-field">
              <label>Parent layer</label>

              <select
                value={relationship.parent_layer_id || ''}
                onChange={e => changeParentLayer(e.target.value)}
              >
                <option value="">No parent layer</option>

                {parentLayers.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            {relationship.parent_layer_id && (
              <>
                <div className="settings-field">
                  <label>Parent field</label>

                  <select
                    value={relationship.parent_field || ''}
                    onChange={e =>
                      editRelationship('parent_field', e.target.value)
                    }
                  >
                    <option value="">Select parent field</option>

                    {(selectedParent?.field_names || []).map(field => (
                      <option key={field} value={field}>
                        {field}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="settings-field">
                  <label>Child reference field</label>

                  <select
                    value={relationship.child_field || ''}
                    onChange={e =>
                      editRelationship('child_field', e.target.value)
                    }
                  >
                    <option value="">Select child field</option>

                    {(layer.field_names || []).map(field => (
                      <option key={field} value={field}>
                        {field}
                      </option>
                    ))}
                  </select>
                </div>

                <p className="settings-help">
                  Example: District.ID → Tehsil.DISTRICT_I
                </p>
              </>
            )}
          </>
        )}

        {/* LAND INFORMATION TAB */}
        {!isRaster && tab === 'land-information' && (
          <>
            <div className="section-heading">
              <Map size={17} />
              <strong>Land Information configuration</strong>
            </div>

            <p className="settings-help">
              Configure how this GIS layer appears in the dynamic Land Information
              page. These settings do not rename or modify original GIS fields.
            </p>

            <label className="switch-line">
              <span>Enable in Land Information</span>
              <input
                type="checkbox"
                checked={!!draft.land_information?.enabled}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      enabled: e.target.checked,
                    },
                  }))
                }
              />
            </label>

            <label className="switch-line">
              <span>Show in Administrative Boundaries</span>
              <input
                type="checkbox"
                checked={!!draft.land_information?.show_in_administrative_boundary}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      show_in_administrative_boundary: e.target.checked,
                    },
                  }))
                }
              />
            </label>

            <div className="settings-field color-field">
              <label>Boundary color</label>
              <input
                type="color"
                value={draft.land_information?.boundary_color || '#2563eb'}
                onChange={e => {
                  const color = e.target.value;
                  setDraft(d => ({
                    ...d,
                    style: { ...d.style, color },
                    land_information: {
                      ...d.land_information,
                      boundary_color: color,
                    },
                  }));
                }}
              />
              <span>{draft.land_information?.boundary_color || '#2563eb'}</span>
            </div>

            <div className="section-separator" />

            <div className="settings-field">
              <label>Display name</label>
              <input
                value={draft.land_information?.display_name || ''}
                placeholder="e.g. District"
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      display_name: e.target.value,
                    },
                  }))
                }
              />
            </div>

            <div className="settings-field">
              <label>Name field (dropdown label)</label>
              <select
                value={draft.land_information?.name_field || ''}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      name_field: e.target.value,
                    },
                  }))
                }
              >
                <option value="">Select name field</option>
                {(layer.field_names || []).map(field => (
                  <option key={field} value={field}>
                    {field}
                  </option>
                ))}
              </select>
              <p className="settings-help">
                This field provides the names displayed in the dropdown.
              </p>
            </div>

            <label className="switch-line">
              <span>Show as a filter</span>
              <input
                type="checkbox"
                checked={!!draft.land_information?.show_filter}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      show_filter: e.target.checked,
                    },
                  }))
                }
              />
            </label>

            <label className="switch-line">
              <span>Show selected boundary on map</span>
              <input
                type="checkbox"
                checked={!!draft.land_information?.show_boundary}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      show_boundary: e.target.checked,
                    },
                  }))
                }
              />
            </label>

            <div className="section-separator" />

            <div className="section-heading">
              <Database size={17} />
              <strong>Verification status filter</strong>
            </div>

            <div className="settings-field">
              <label>Verification field</label>
              <select
                value={draft.land_information?.verification_field || ''}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      verification_field: e.target.value,
                    },
                  }))
                }
              >
                <option value="">Not configured</option>
                {(layer.field_names || []).map(field => (
                  <option key={field} value={field}>
                    {field}
                  </option>
                ))}
              </select>
              <p className="settings-help">
                Choose the attribute used by the Verified and Unverified map
                filters.
              </p>
            </div>

            <div className="settings-field">
              <label>Verified value</label>
              <input
                value={draft.land_information?.verified_value || ''}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      verified_value: e.target.value,
                    },
                  }))
                }
              />
            </div>

            <div className="settings-field">
              <label>Unverified value</label>
              <input
                value={draft.land_information?.unverified_value || ''}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      unverified_value: e.target.value,
                    },
                  }))
                }
              />
            </div>

            <div className="settings-field">
              <label>Filter order</label>
              <input
                type="number"
                min="1"
                step="1"
                value={draft.land_information?.filter_order ?? 1}
                onChange={e =>
                  setDraft(d => ({
                    ...d,
                    land_information: {
                      ...d.land_information,
                      filter_order: Number(e.target.value),
                    },
                  }))
                }
              />
              <p className="settings-help">
                Lower numbers appear first. For example, District = 1,
                Tehsil = 2, Mauza = 3.
              </p>
            </div>
          </>
        )}


        {/* APPEARANCE TAB */}
        {tab === 'appearance' && (
          <>
            <div className="section-heading">
              <Palette size={17} />
              <strong>Appearance</strong>
            </div>

            {isRaster ? (
              <div className="settings-field">
                <label>
                  Raster opacity{' '}
                  <strong>{draft.style?.raster_opacity ?? 1}</strong>
                </label>

                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={draft.style?.raster_opacity ?? 1}
                  onChange={e =>
                    editStyle('raster_opacity', Number(e.target.value))
                  }
                />
              </div>
            ) : (
              <>
                <div className="settings-field color-field">
                  <label>Layer color</label>

                  <input
                    type="color"
                    aria-label="Layer color"
                    value={draft.style?.color || '#2563eb'}
                    onChange={e => {
                      const color = e.target.value;
                      setDraft(d => ({
                        ...d,
                        style: { ...d.style, color },
                        land_information: {
                          ...d.land_information,
                          boundary_color: color,
                        },
                      }));
                    }}
                  />

                  <span>{draft.style?.color || '#2563eb'}</span>
                </div>

                <div className="section-separator" />
                <div className="section-heading"><Palette size={16}/><strong>Vector display method</strong></div>
                <p className="settings-help">You do not have to symbolize every attribute or every value. Choose a suitable display method for this layer.</p>
                <div className="settings-field">
                  <label>Rendering method</label>
                  <select value={renderMode} onChange={e => changeSymbologyMode(e.target.value)}>
                    <option value="single">Single color (entire layer)</option>
                    <option value="categorized">Categorized (selected attribute values only)</option>
                    {layer.geometry_type === 'Polygon' && <option value="outline">Boundary outline only (no fill)</option>}
                    <option value="none">No map symbol (data/attributes only)</option>
                  </select>
                </div>
                {renderMode === 'outline' && <p className="settings-help">Boundary polygon: display the outline using the layer color and line width, with no polygon fill. No field selection is required.</p>}
                {renderMode === 'none' && <p className="settings-help">This layer remains in the catalog and its attribute table is accessible, but its geometry and labels are not drawn on the map.</p>}
                {renderMode === 'categorized' && categorized && <>
                  <div className="settings-field">
                    <label>Attribute field (optional until you choose categorized styling)</label>
                    <select value={categorized.field || ''} onChange={e => changeCategoryField(e.target.value)}>
                      <option value="">Choose a meaningful field (e.g. LandUse, Status)</option>
                      {(layer.field_names || []).map(field => <option key={field} value={field}>{field}</option>)}
                    </select>
                  </div>
                  {isIdentifierField && <p className="settings-help">This looks like a unique identifier field. Land-use/status fields are usually more useful than per-feature IDs; you can still use it if intentional.</p>}
                  <button type="button" className="button secondary full" disabled={!categorized.field || categoryLoading}
                    onClick={generateCategories}>
                    {categoryLoading ? 'Reading values…' : 'Find available values (do not auto-assign)'}
                  </button>
                  {categoryMessage && <p className="settings-help" role="status">{categoryMessage}</p>}
                  {categoryCandidates.length > 0 && <div className="category-symbol-list" aria-label="Available values for selective categorization">
                    <strong>Choose values to color · {selectedCategoryValues.size} selected</strong>
                    {categoryCandidates.length > 12 && <input type="search" aria-label="Search category values"
                      placeholder="Search values" value={categorySearch} onChange={e => setCategorySearch(e.target.value)}/>}
                    <div className="category-scroll">
                      {categoryCandidatesShown.map(entry => <div className="category-symbol-row" key={entry.value}>
                        <input type="checkbox" checked={selectedCategoryValues.has(entry.value)}
                          aria-label={`Include ${entry.value || '(No value)'}`} onChange={() => toggleCategory(entry.value)}/>
                        <span title={entry.value || '(No value)'}>{entry.value || '(No value)'}
                          {entry.count != null ? ` (${entry.count})` : ''}</span>
                        {selectedCategoryValues.has(entry.value) && <input type="color"
                          aria-label={`Color for ${entry.value || '(No value)'}`}
                          value={categorized.categories.find(item => item.value === entry.value)?.color || '#2563eb'}
                          onChange={e => changeCategoryColor(entry.value, e.target.value)}/>}
                      </div>)}
                    </div>
                  </div>}
                  {categorized.categories?.some(entry => !categoryCandidates.some(item => item.value === entry.value)) && <div className="category-symbol-list">
                    <strong>Other selected values</strong>
                    {(categorized.categories || []).filter(entry => !categoryCandidates.some(item => item.value === entry.value)).map(entry =>
                      <div className="category-symbol-row" key={entry.value}>
                        <input type="color" aria-label={`Color for ${entry.value || '(No value)'}`}
                          value={entry.color} onChange={e => changeCategoryColor(entry.value, e.target.value)}/>
                        <span>{entry.value || '(No value)'}</span>
                        <button type="button" aria-label={`Remove ${entry.value || '(No value)'}`} onClick={() => removeCategory(entry.value)}><X size={14}/></button>
                      </div>)}
                  </div>}
                  {categorized.field && <div className="category-manual-row">
                    <input value={manualCategory} maxLength={255} aria-label="Additional category value"
                      placeholder="Add one value manually" onChange={e => setManualCategory(e.target.value)}/>
                    <button type="button" className="button secondary" onClick={addManualCategory}
                      disabled={!manualCategory.trim() || categorized.categories?.length >= 100}>Add</button>
                  </div>}
                  <div className="settings-field color-field">
                    <label>Other / unassigned values (neutral color)</label>
                    <input type="color" aria-label="Other category color"
                      value={categorized.default_color || '#9ca3af'}
                      onChange={e => editStyle('categorized', { ...categorized, default_color: e.target.value })}/>
                    <span>{categorized.default_color || '#9ca3af'}</span>
                  </div>
                  <p className="settings-help">Only checked values get individual colors. Unassigned values use the neutral color. No attributes are modified.</p>
                </>}

                {layer.geometry_type === 'Polygon' && renderMode !== 'outline' && renderMode !== 'none' && (
                  <div className="settings-field">
                    <label>
                      Fill opacity{' '}
                      <strong>{draft.style?.fill_opacity ?? 0.3}</strong>
                    </label>

                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={draft.style?.fill_opacity ?? 0.3}
                      onChange={e =>
                        editStyle('fill_opacity', Number(e.target.value))
                      }
                    />
                  </div>
                )}

                {renderMode === 'none' ? null : layer.geometry_type !== 'Point' ? (
                  <div className="settings-field">
                    <label>
                      Line width{' '}
                      <strong>{draft.style?.line_width ?? 3}px</strong>
                    </label>

                    <input
                      type="range"
                      min="0.5"
                      max="12"
                      step="0.5"
                      value={draft.style?.line_width ?? 3}
                      onChange={e =>
                        editStyle('line_width', Number(e.target.value))
                      }
                    />
                  </div>
                ) : (
                  <div className="settings-field">
                    <label>
                      Point radius{' '}
                      <strong>{draft.style?.point_radius ?? 6}px</strong>
                    </label>

                    <input
                      type="range"
                      min="2"
                      max="18"
                      step="1"
                      value={draft.style?.point_radius ?? 6}
                      onChange={e =>
                        editStyle('point_radius', Number(e.target.value))
                      }
                    />
                  </div>
                )}
              </>
            )}

            <button
              className="button full secondary"
              onClick={() => onZoom(layer)}
            >
              <Compass size={15} />
              Zoom to layer
            </button>
          </>
        )}

        {/* DATA TAB */}
        {tab === 'data' && (
          <>
            <div className="section-heading">
              <Database size={17} />
              <strong>Storage and service</strong>
            </div>

            <div className="db-table-card">
              <span>
                {published
                  ? 'GeoServer published layer'
                  : 'Legacy PostgreSQL table'}
              </span>

              <strong>
                {published
                  ? `${layer.publication.workspace}:${layer.publication.name}`
                  : `public.${layer.table_name || 'pending'}`}
              </strong>

              <small>
                {published
                  ? `${layer.publication.kind.toUpperCase()} · File storage · v${layer.version}`
                  : 'PostGIS · legacy dataset'}
              </small>
            </div>

            <div className="settings-field">
              <label>Layer name (display only)</label>
              <input
                value={draft.name || ''}
                onChange={e => edit('name', e.target.value)}
              />
            </div>

            <div className="settings-field">
              <label>Group</label>
              <input
                value={draft.group || ''}
                onChange={e => edit('group', e.target.value)}
              />
            </div>

            <div className="metadata-detail">
              <span>Original CRS</span>
              <strong>{layer.source_crs}</strong>
            </div>

            <div className="metadata-detail">
              <span>Source filename</span>
              <strong title={layer.source_filename}>
                {layer.source_filename}
              </strong>
            </div>

            <div className="metadata-detail">
              <span>Project ID</span>
              <strong>{layer.project_id ?? 'Global / none'}</strong>
            </div>

            <div className="section-separator" />

            <div className="section-heading">
              <Replace size={17} />
              <strong>Replace dataset</strong>
            </div>

            <p className="settings-help">
              Replace the dataset while keeping the same layer identity and settings.
              Published file layers retain the previous version.
            </p>

            <label
              className={`button secondary full file-button ${
                replacing ? 'disabled' : ''
              }`}
            >
              <Replace size={15} />
              {replacing ? 'Replacing…' : 'Choose replacement file'}

              <input
                disabled={replacing || busy}
                type="file"
                accept={isRaster ? '.tif,.tiff' : '.zip'}
                onChange={replace}
              />
            </label>

            {published && layer.version > 1 && (
              <button
                className="button secondary full"
                disabled={busy || replacing}
                onClick={async () => {
                  if (
                    !window.confirm(
                      'Switch back to the previous published data version?'
                    )
                  ) {
                    return;
                  }

                  setBusy(true);

                  try {
                    await api.rollback(layer.id);
                    await onUpdated(layer.id, null, true);
                    notify('Previous publication restored.');
                  } catch (e) {
                    notify(e.message, 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Rollback previous version
              </button>
            )}

            <button
              className="button danger-text full"
              disabled={busy || replacing}
              onClick={remove}
            >
              <Trash2 size={15} />
              Remove layer
            </button>
          </>
        )}

      </div>

      {/* Save button */}
      <div className="settings-footer">
        <button
          className="button primary full"
          onClick={save}
          disabled={busy || replacing}
        >
          <Save size={16} />
          {busy ? 'Saving…' : 'Save configuration'}
        </button>
      </div>
    </aside>
  );
}
