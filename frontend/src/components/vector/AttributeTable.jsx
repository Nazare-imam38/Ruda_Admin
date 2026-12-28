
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
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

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
  }, [layer.id, layer.version, layer.updated_at, page, refreshKey]);

  useEffect(() => {
    const query = searchTerm.trim().toLocaleLowerCase();
    if (!query) {
      setSearchRows(null);
      setSearching(false);
      setSearchError('');
      return undefined;
    }

    let active = true;
    setSearchRows(null);
    setSearching(true);
    setSearchError('');

    const timeout = setTimeout(async () => {
      try {
        const firstPage = await api.attributes(layer.id, 1, 100);
        const rows = [...(firstPage.rows || [])];

        for (let nextPage = 2; nextPage <= (firstPage.total_pages || 1); nextPage += 1) {
          const result = await api.attributes(layer.id, nextPage, 100);
          rows.push(...(result.rows || []));
        }

        if (active) {
          setSearchRows(rows.filter(row =>
            firstPage.fields.some(field =>
              String(row[field] ?? '').toLocaleLowerCase().includes(query)
            )
          ));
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
  }, [layer.id, layer.version, layer.updated_at, refreshKey, searchTerm]);

  const isSearching = Boolean(searchTerm.trim());
  const pageSize = data?.page_size || 25;
  const totalPages = isSearching
    ? searchRows
      ? Math.max(1, Math.ceil(searchRows.length / pageSize))
      : null
    : data?.total_pages;
  const rowsToRender = isSearching && searchRows
    ? searchRows.slice((page - 1) * pageSize, page * pageSize)
    : data?.rows || [];

  useEffect(() => {
    if (isSearching && searchRows && page > totalPages) {
      setPage(totalPages);
    }
  }, [isSearching, page, searchRows, totalPages]);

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
                : `${(searchRows?.length || 0).toLocaleString()} matches`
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
        <div className="panel-loading">Searching all records...</div>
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
