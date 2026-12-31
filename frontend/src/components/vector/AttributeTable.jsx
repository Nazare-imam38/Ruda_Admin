
import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  X,
  Table2,
  Pencil,
  Save,
  Trash2,
  Link2,
  Search,
} from 'lucide-react';
import { api } from '../../api';

export default function AttributeTable({ layer, layers = [], onClose }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editValues, setEditValues] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [toast, setToast] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchRows, setSearchRows] = useState(null);
  const [searchCount, setSearchCount] = useState(0);
  const [searchTotalPages, setSearchTotalPages] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkMatchField, setBulkMatchField] = useState('');
  const [bulkMatchValue, setBulkMatchValue] = useState('');
  const [bulkUpdateField, setBulkUpdateField] = useState('');
  const [bulkUpdateValue, setBulkUpdateValue] = useState('');
  const [bulkMatched, setBulkMatched] = useState(null);
  const [bulkAction, setBulkAction] = useState('');
  const [bulkError, setBulkError] = useState('');
  const [bulkMatchOptions, setBulkMatchOptions] = useState([]);
  const [bulkValuesLoading, setBulkValuesLoading] = useState(false);

  const relationship = layer.relationship || {};

  const hasRelationship =
    !!relationship.parent_layer_id &&
    !!relationship.parent_field &&
    !!relationship.child_field;

  const parentLayer = layers.find(
    item => String(item.id) === String(relationship.parent_layer_id)
  );

  const parentLayerName =
    parentLayer?.name || 'Parent layer';

  const childField = relationship.child_field;
  const parentField = relationship.parent_field;

  useEffect(() => {
    setPage(1);
    setEditingId(null);
    setSearchTerm('');
  }, [layer.id]);

  useEffect(() => {
    let active = true;

    if (searchTerm.trim()) return () => { active = false; };

    setError('');
    setData(null);

    api.attributes(layer.id, page)
      .then(result => {
        if (active) setData(result);
      })
      .catch(e => {
        if (active) setError(e.message);
      });

    return () => {
      active = false;
    };
  }, [layer.id, layer.version, layer.updated_at, page, refreshKey, searchTerm]);

  useEffect(() => {
    const query = searchTerm.trim().toLocaleLowerCase();
    if (!query) {
      setSearchRows(null);
      setSearchCount(0);
      setSearchTotalPages(0);
      setSearching(false);
      setSearchError('');
      return undefined;
    }

    let active = true;
    setSearchRows(null);
    setSearchCount(0);
    setSearchTotalPages(0);
    setSearching(true);
    setSearchError('');

    const timeout = setTimeout(async () => {
      try {
        const result = await api.attributes(layer.id, page, 25, { search: query });
        if (active) {
          setSearchRows(result.rows || []);
          setSearchCount(result.count || 0);
          setSearchTotalPages(result.total_pages || 0);
        }
      } catch (e) {
        if (active) setSearchError(e.message);
      } finally {
        if (active) setSearching(false);
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [layer.id, layer.version, layer.updated_at, refreshKey, searchTerm, page]);

  const isSearching = Boolean(searchTerm.trim());
  const pageSize = data?.page_size || 25;
  const totalPages = isSearching
    ? searchRows
      ? searchTotalPages
      : null
    : data?.total_pages;
  const rowsToRender = isSearching && searchRows
    ? searchRows
    : data?.rows || [];

  useEffect(() => {
    if (isSearching && searchRows && page > totalPages) {
      setPage(totalPages);
    }
  }, [isSearching, page, searchRows, totalPages]);

  useEffect(() => {
    if (!bulkEditOpen || !bulkMatchField) return undefined;
    let active = true;
    setBulkValuesLoading(true);
    setBulkMatchOptions([]);
    setBulkMatchValue('');
    setBulkMatched(null);
    setBulkError('');
    api.distinctLayerValues(layer.id, bulkMatchField)
      .then(result => {
        if (active) setBulkMatchOptions(result.values || []);
      })
      .catch(error => {
        if (active) setBulkError(error.message);
      })
      .finally(() => {
        if (active) setBulkValuesLoading(false);
      });
    return () => { active = false; };
  }, [bulkEditOpen, bulkMatchField, layer.id]);

  function startEditing(row) {
    setEditingId(row.id);

    const values = {};

    data.fields.forEach(field => {
      values[field] = row[field] ?? '';
    });

    setEditValues(values);
    setError('');
    setToast({ type: 'success', message: 'Editing started.' });
  }

  function cancelEditing() {
    setEditingId(null);
    setEditValues({});
  }

  async function saveRow(featureId) {
    try {
      setBusyId(featureId);
      setError('');
      setToast(null);

      await api.updateFeature(layer.id, featureId, editValues);

      setEditingId(null);
      setEditValues({});
      setToast({
        type: 'success',
        message: 'Changes saved successfully.',
      });

      setRefreshKey(value => value + 1);
    } catch (e) {
      setError(e.message);
      setToast({ type: 'error', message: e.message });
    } finally {
      setBusyId(null);
    }
  }

  async function deleteRow(featureId) {
    const confirmed = window.confirm(
      'Are you sure you want to permanently delete this feature?'
    );

    if (!confirmed) return;

    try {
      setBusyId(featureId);
      setError('');
      setToast(null);

      await api.deleteFeature(layer.id, featureId);

      setEditingId(null);
      setEditValues({});

      setToast({
        type: 'success',
        message: 'Feature deleted successfully.',
      });

      if (!isSearching && data.rows.length === 1 && page > 1) {
        setPage(value => value - 1);
      } else {
        setRefreshKey(value => value + 1);
      }
    } catch (e) {
      setError(e.message);
      setToast({ type: 'error', message: e.message });
    } finally {
      setBusyId(null);
    }
  }

  async function previewBulkUpdate() {
    if (!bulkMatchField || !bulkUpdateField || !bulkMatchValue.trim()) {
      setBulkError('Choose both columns and enter the value to match.');
      return;
    }
    try {
      setBulkAction('checking');
      setBulkError('');
      setError('');
      const result = await api.bulkUpdateFeatures(layer.id, {
        match_field: bulkMatchField,
        match_value: bulkMatchValue,
        update_field: bulkUpdateField,
        update_value: bulkUpdateValue,
        preview: true,
      });
      setBulkMatched(result.matched);
    } catch (e) {
      setBulkError(e.message);
    } finally {
      setBulkAction('');
    }
  }

  async function applyBulkUpdate() {
    if (!bulkMatched) return;
    const confirmed = window.confirm(
      `Change ${bulkUpdateField} for ${bulkMatched.toLocaleString()} records where ${bulkMatchField} equals "${bulkMatchValue}"?`,
    );
    if (!confirmed) return;

    try {
      setBulkAction('updating');
      setBulkError('');
      setError('');
      const result = await api.bulkUpdateFeatures(layer.id, {
        match_field: bulkMatchField,
        match_value: bulkMatchValue,
        update_field: bulkUpdateField,
        update_value: bulkUpdateValue,
      });
      setToast({ type: 'success', message: `Updated ${result.updated.toLocaleString()} records.` });
      setBulkEditOpen(false);
      setBulkMatched(null);
      setRefreshKey(value => value + 1);
    } catch (e) {
      setBulkError(e.message);
    } finally {
      setBulkAction('');
    }
  }

  const linkedFieldVisible =
    hasRelationship && data?.fields?.includes(childField);

  return (
    <div className="attributes-panel">

      {toast && (
        <div
          className={`attribute-toast ${toast.type}`}
          role="status"
        >
          {toast.message}
          <button
            onClick={() => setToast(null)}
            aria-label="Close notification"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="attributes-header">
        <div className="attributes-title">
          <Table2 size={18} />
          <strong>{layer.name}</strong>

          <span>
            {isSearching
              ? searching || !searchRows
                ? 'Searching...'
                : `${searchCount.toLocaleString()} matches`
              : `${(data?.count ?? layer.feature_count).toLocaleString()} features`}
          </span>
        </div>

        <label className="attribute-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={searchTerm}
            onChange={event => {
              setSearchTerm(event.target.value);
              setPage(1);
            }}
            placeholder="Search all columns..."
            aria-label="Search all attribute columns"
          />
        </label>

        <button
          type="button"
          className="bulk-edit-button"
          disabled={!data || data.disabled || !data.fields.length}
          onClick={() => {
            setBulkMatchField(data?.fields.includes('Tehsil') ? 'Tehsil' : data?.fields[0] || '');
            setBulkUpdateField(data?.fields.includes('Tehsil_ID') ? 'Tehsil_ID' : data?.fields[0] || '');
            setBulkMatchValue('');
            setBulkUpdateValue('');
            setBulkMatched(null);
            setBulkError('');
            setBulkEditOpen(true);
          }}
        >
          <Pencil size={14}/> Bulk edit
        </button>

        <div className="attrs-pager">
          <button
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => setPage(value => value - 1)}
          >
            <ChevronLeft size={16} />
          </button>

          <span>Page {page} / {totalPages ?? '...'}</span>

          <button
            aria-label="Next page"
            disabled={!data || !totalPages || page >= totalPages}
            onClick={() => setPage(value => value + 1)}
          >
            <ChevronRight size={16} />
          </button>

          <button
            aria-label="Close attributes"
            className="attrs-close"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </div>
      </div>

      {bulkEditOpen && data && (
        <div className="bulk-edit-backdrop" role="presentation">
          <section className="bulk-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-edit-title">
            <div className="bulk-edit-heading">
              <div>
                <h2 id="bulk-edit-title">Update matching records</h2>
                <p>For example: where Tehsil is Ferozewala, set Tehsil_ID to the new ID.</p>
                <p>Matching uses the exact selected value. Review the match count before confirming.</p>
              </div>
              <button type="button" aria-label="Close bulk edit" onClick={() => setBulkEditOpen(false)}><X size={18}/></button>
            </div>
            <label>
              Match column
              <select value={bulkMatchField} onChange={event => { setBulkMatchField(event.target.value); setBulkMatched(null); }}>
                {data.fields.map(field => <option key={field} value={field}>{field}</option>)}
              </select>
            </label>
            <label>
              Match value
              <select value={bulkMatchValue} disabled={bulkValuesLoading} onChange={event => { setBulkMatchValue(event.target.value); setBulkMatched(null); }}>
                <option value="">{bulkValuesLoading ? 'Loading values...' : 'Select a value'}</option>
                {bulkMatchOptions.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label>
              Column to change
              <select value={bulkUpdateField} onChange={event => { setBulkUpdateField(event.target.value); setBulkMatched(null); }}>
                {data.fields.map(field => <option key={field} value={field}>{field}</option>)}
              </select>
            </label>
            <label>
              New value
              <input value={bulkUpdateValue} onChange={event => { setBulkUpdateValue(event.target.value); setBulkMatched(null); }} placeholder="New ID" />
            </label>
            {bulkMatched !== null && <p className="bulk-edit-match-count">{bulkMatched.toLocaleString()} records match this condition.</p>}
            {bulkError && <p className="bulk-edit-error" role="alert">{bulkError}</p>}
            <div className="bulk-edit-actions">
              <button type="button" className="secondary" disabled={Boolean(bulkAction)} onClick={() => setBulkEditOpen(false)}>Cancel</button>
              <button type="button" disabled={Boolean(bulkAction) || bulkValuesLoading} onClick={previewBulkUpdate}>{bulkAction === 'checking' ? 'Checking...' : 'Check matching records'}</button>
              <button type="button" className="primary" disabled={Boolean(bulkAction) || !bulkMatched} onClick={applyBulkUpdate}>{bulkAction === 'updating' ? 'Updating...' : 'Confirm update'}</button>
            </div>
          </section>
        </div>
      )}

      {/* Relationship information */}
      {hasRelationship && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            padding: '10px 14px',
            margin: '0 12px 10px',
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
            borderRadius: '8px',
            color: '#065f46',
            fontSize: '12px',
          }}
        >
          <Link2 size={16} />

          <strong>Relationship enabled:</strong>

          <span>
            <strong>{layer.name}</strong> is connected to{' '}
            <strong>{parentLayerName}</strong>
            {' '}({childField} → {parentField})
          </span>

          {linkedFieldVisible && (
            <span
              style={{
                marginLeft: 'auto',
                fontWeight: 600,
              }}
            >
              Linked column highlighted
            </span>
          )}
        </div>
      )}

      {error || searchError ? (
        <div className="panel-error">{error || searchError}</div>
      ) : isSearching && (searching || !searchRows) ? (
        <div className="panel-loading">Searching records...</div>
      ) : !data ? (
        <div className="panel-loading">Loading records…</div>
      ) : data.disabled ? (
        <div className="panel-loading">
          Attribute table disabled in layer settings.
        </div>
      ) : data.fields.length === 0 ? (
        <div className="panel-loading">
          No attribute columns selected. Open Layer settings → Attributes to
          select columns.
        </div>
      ) : (
        <div className="attributes-scroller">
          <table>
            <thead>
              <tr>
                <th>#</th>

                {data.fields.map(field => {
                  const isLinked =
                    hasRelationship && field === childField;

                  return (
                    <th
                      key={field}
                      style={
                        isLinked
                          ? {
                              background: '#ccfbf1',
                              color: '#0f766e',
                              borderBottom: '2px solid #0d9488',
                            }
                          : undefined
                      }
                      title={
                        isLinked
                          ? `Linked to ${parentLayerName}.${parentField}`
                          : field
                      }
                    >
                      {isLinked ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <Link2 size={14} />
                          {field}
                          <span
                            style={{
                              fontSize: '10px',
                              background: '#0f766e',
                              color: '#fff',
                              padding: '2px 5px',
                              borderRadius: '4px',
                            }}
                          >
                            LINKED
                          </span>
                        </span>
                      ) : (
                        field
                      )}
                    </th>
                  );
                })}

                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {rowsToRender.length ? (
                rowsToRender.map((row, i) => {
                  const isEditing = editingId === row.id;
                  const isBusy = busyId === row.id;

                  return (
                    <tr key={row._row_id ?? row.id ?? i}>
                      <td>{(page - 1) * pageSize + i + 1}</td>

                      {data.fields.map(field => {
                        const isLinked =
                          hasRelationship && field === childField;

                        return (
                          <td
                            key={field}
                            style={
                              isLinked
                                ? {
                                    background: '#f0fdfa',
                                    color: '#0f766e',
                                    fontWeight: 600,
                                    borderLeft: '1px solid #ccfbf1',
                                    borderRight: '1px solid #ccfbf1',
                                  }
                                : undefined
                            }
                            title={
                              isLinked
                                ? `Relationship: ${parentLayerName}.${parentField}`
                                : String(row[field] ?? '')
                            }
                          >
                            {isEditing ? (
                              <input
                                type="text"
                                value={editValues[field] ?? ''}
                                onChange={e =>
                                  setEditValues(values => ({
                                    ...values,
                                    [field]: e.target.value,
                                  }))
                                }
                                disabled={isBusy}
                              />
                            ) : (
                              <span>
                                {row[field] == null
                                  ? '—'
                                  : String(row[field])}
                              </span>
                            )}
                          </td>
                        );
                      })}

                      <td>
                        {isEditing ? (
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              title="Save changes"
                              onClick={() => saveRow(row.id)}
                              disabled={isBusy}
                            >
                              <Save size={15} />
                            </button>

                            <button
                              title="Cancel editing"
                              onClick={cancelEditing}
                              disabled={isBusy}
                            >
                              <X size={15} />
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              title="Edit feature"
                              onClick={() => startEditing(row)}
                              disabled={
                                busyId !== null || editingId !== null
                              }
                            >
                              <Pencil size={15} />
                            </button>

                            <button
                              title="Delete feature"
                              onClick={() => deleteRow(row.id)}
                              disabled={
                                busyId !== null || editingId !== null
                              }
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={data.fields.length + 2} className="attribute-empty">
                    {isSearching ? 'No records match your search.' : 'No records available.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
