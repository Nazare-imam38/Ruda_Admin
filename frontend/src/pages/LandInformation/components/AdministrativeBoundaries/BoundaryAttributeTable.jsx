import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  Save,
  Search,
  X,
} from 'lucide-react';
import { api } from '../../../../api';

const PAGE_SIZE = 25;
const REQUEST_PAGE_SIZE = 200;

async function loadAllAttributeRows(layerId) {
  const firstPage = await api.attributes(layerId, 1, REQUEST_PAGE_SIZE);
  const rows = [...(firstPage.rows || [])];

  for (
    let startPage = 2;
    startPage <= (firstPage.total_pages || 1);
    startPage += 4
  ) {
    const pageNumbers = Array.from(
      { length: Math.min(4, firstPage.total_pages - startPage + 1) },
      (_, index) => startPage + index
    );
    const pages = await Promise.all(
      pageNumbers.map(page => api.attributes(layerId, page, REQUEST_PAGE_SIZE))
    );
    pages.forEach(page => rows.push(...(page.rows || [])));
  }

  return { fields: firstPage.fields || [], rows };
}

export default function BoundaryAttributeTable({ layer, onClose, onUpdated }) {
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchRows, setSearchRows] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editValues, setEditValues] = useState({});
  const [savingId, setSavingId] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState('');
  const canEdit = Boolean(layer.table_name);

  useEffect(() => {
    setPage(1);
    setQuery('');
    setSubmittedQuery('');
    setSearchRows(null);
    setError('');
    setEditingId(null);
    setNotice('');

    let active = true;
    setData(null);
    setLoading(true);
    api.attributes(layer.id, 1, PAGE_SIZE)
      .then(result => {
        if (active) setData(result);
      })
      .catch(err => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [layer.id, layer.version, layer.updated_at, refreshKey]);

  useEffect(() => {
    if (submittedQuery.trim() || page === 1) return undefined;

    let active = true;
    setLoading(true);
    api.attributes(layer.id, page, PAGE_SIZE)
      .then(result => {
        if (active) setData(result);
      })
      .catch(err => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [layer.id, page, submittedQuery, refreshKey]);

  useEffect(() => {
    const normalizedQuery = submittedQuery.trim().toLocaleLowerCase();
    if (!normalizedQuery) {
      setSearchRows(null);
      setSearching(false);
      return undefined;
    }

    let active = true;
    setSearchRows(null);
    setSearching(true);
    setError('');

    async function searchRowsAcrossLayer() {
      try {
        const allData = await loadAllAttributeRows(layer.id);
        if (!active) return;
        const matchingRows = allData.rows.filter(row =>
          allData.fields.some(field =>
            String(row[field] ?? '')
              .toLocaleLowerCase()
              .includes(normalizedQuery)
          )
        );
        setSearchRows(matchingRows);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setSearching(false);
      }
    }

    searchRowsAcrossLayer();
    return () => {
      active = false;
    };
  }, [layer.id, submittedQuery, refreshKey]);

  const isSearching = Boolean(submittedQuery.trim());
  const fields = data?.fields || [];
  const filteredCount = searchRows?.length || 0;
  const totalPages = isSearching
    ? searchRows
      ? Math.max(1, Math.ceil(filteredCount / PAGE_SIZE))
      : null
    : data?.total_pages;
  const rows = isSearching && searchRows
    ? searchRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    : data?.rows || [];
  const count = isSearching
    ? searchRows?.length || 0
    : data?.count ?? layer.feature_count;

  useEffect(() => {
    if (isSearching && searchRows && totalPages && page > totalPages) {
      setPage(totalPages);
    }
  }, [isSearching, page, searchRows, totalPages]);

  function startEditing(row) {
    setEditingId(row.id);
    setEditValues(Object.fromEntries(
      fields.map(field => [field, row[field] ?? ''])
    ));
    setError('');
    setNotice('');
  }

  function cancelEditing() {
    setEditingId(null);
    setEditValues({});
  }

  async function saveRow(row) {
    const changedValues = Object.fromEntries(
      fields
        .filter(field => String(row[field] ?? '') !== String(editValues[field] ?? ''))
        .map(field => [field, editValues[field]])
    );
    if (!Object.keys(changedValues).length) {
      cancelEditing();
      return;
    }

    try {
      setSavingId(row.id);
      setError('');
      setNotice('');
      const result = await api.updateFeature(layer.id, row.id, changedValues);
      setEditingId(null);
      setEditValues({});
      setNotice('Changes saved successfully.');
      onUpdated?.(layer.id, result.updated_at);
      setPage(1);
      setRefreshKey(value => value + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingId(null);
    }
  }

  function runSearch(event) {
    event.preventDefault();
    setPage(1);
    setSubmittedQuery(query);
  }

  function clearSearch() {
    setQuery('');
    setSubmittedQuery('');
    setSearchRows(null);
    setPage(1);
  }

  return (
    <section
      className="absolute bottom-4 right-4 z-40 flex h-[min(260px,45vh)] w-[min(720px,calc(100%-2rem))] flex-col overflow-hidden rounded-xl border border-emerald-700 bg-[#031f19]/[0.97] text-emerald-50 shadow-2xl max-sm:bottom-2 max-sm:right-2 max-sm:w-[calc(100%-1rem)]"
      aria-label={`${layer.name} attribute table`}
    >
      <header className="flex min-h-10 items-center gap-2 border-b border-emerald-900 px-3">
        <span className="h-2 w-2 rounded-full bg-emerald-400" />
        <strong className="min-w-0 flex-1 truncate text-[11px] uppercase tracking-wide text-emerald-200">
          {layer.land_information?.display_name || layer.name}
        </strong>
        <span className="whitespace-nowrap rounded bg-emerald-900/70 px-2 py-1 text-[10px] font-semibold text-emerald-200">
          {Number(count || 0).toLocaleString()} rows
        </span>
        <button
          type="button"
          className="grid h-7 w-7 shrink-0 place-items-center rounded text-emerald-100/70 hover:bg-emerald-800 hover:text-white"
          aria-label="Close attribute table"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>

      <form
        className="flex flex-wrap items-center gap-2 border-b border-emerald-900/70 px-3 py-2"
        onSubmit={runSearch}
      >
        <label className="flex min-w-[160px] flex-1 items-center gap-2 rounded-md border border-emerald-800 bg-[#061711] px-2.5 py-1.5 text-emerald-200/60 focus-within:border-emerald-500">
          <Search size={14} />
          <input
            className="min-w-0 flex-1 bg-transparent text-[11px] text-white outline-none placeholder:text-emerald-100/40"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={`Search ${layer.name.toLowerCase()}...`}
            aria-label={`Search all ${layer.name} columns`}
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-lime-400 px-3 py-1.5 text-[10px] font-bold text-emerald-950 hover:bg-lime-300"
        >
          Search
        </button>
        <button
          type="button"
          className="rounded-md border border-emerald-800 px-3 py-1.5 text-[10px] font-semibold text-emerald-100/80 hover:bg-emerald-900"
          onClick={clearSearch}
        >
          Clear
        </button>
        <div className="ml-auto flex items-center gap-1 text-[10px] text-emerald-100/70">
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded hover:bg-emerald-900 disabled:opacity-40"
            aria-label="Previous attribute page"
            disabled={page <= 1}
            onClick={() => setPage(current => current - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <span className="whitespace-nowrap">
            Page {page} / {totalPages ?? '...'}
          </span>
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded hover:bg-emerald-900 disabled:opacity-40"
            aria-label="Next attribute page"
            disabled={!totalPages || page >= totalPages || searching}
            onClick={() => setPage(current => current + 1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </form>

      <div className="min-h-0 flex-1 overflow-auto">
        {error ? (
          <p className="p-3 text-xs text-red-300" role="alert">{error}</p>
        ) : loading || searching ? (
          <p className="p-3 text-xs text-emerald-100/65">
            {searching ? 'Searching all records...' : 'Loading attributes...'}
          </p>
        ) : !data?.fields?.length ? (
          <p className="p-3 text-xs text-emerald-100/65">
            No attribute columns are available for this layer.
          </p>
        ) : (
          <>
            {notice && (
              <p className="px-3 py-1.5 text-[10px] text-lime-300" role="status">
                {notice}
              </p>
            )}
            {!canEdit && (
              <p className="px-3 py-1.5 text-[10px] text-amber-200/80">
                Editing is unavailable because this layer has no managed PostGIS table.
              </p>
            )}
            <table className="w-full min-w-max border-collapse text-left text-[10px]">
              <thead className="sticky top-0 bg-[#082d22] text-emerald-200">
                <tr>
                  <th className="px-3 py-2 font-bold">SR NO.</th>
                  {fields.map(field => (
                    <th key={field} className="px-3 py-2 font-bold">{field}</th>
                  ))}
                  {canEdit && <th className="px-3 py-2 font-bold">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rows.length ? rows.map((row, index) => {
                  const isEditing = editingId === row.id;
                  const isSaving = savingId === row.id;
                  return (
                    <tr
                      key={row.id ?? row._row_id ?? index}
                      className="border-t border-emerald-900/70 hover:bg-emerald-900/30"
                    >
                      <td className="px-3 py-2 text-emerald-100/65">
                        {(page - 1) * PAGE_SIZE + index + 1}
                      </td>
                      {fields.map(field => (
                        <td
                          key={field}
                          className="max-w-[240px] truncate px-3 py-2 text-emerald-50"
                          title={String(row[field] ?? '')}
                        >
                          {isEditing ? (
                            <input
                              className="w-full min-w-20 rounded border border-emerald-700 bg-[#061711] px-1.5 py-1 text-[10px] text-white outline-none focus:border-lime-400"
                              value={editValues[field] ?? ''}
                              disabled={isSaving}
                              onChange={event =>
                                setEditValues(values => ({
                                  ...values,
                                  [field]: event.target.value,
                                }))
                              }
                              aria-label={`Edit ${field}`}
                            />
                          ) : (
                            row[field] == null ? '—' : String(row[field])
                          )}
                        </td>
                      ))}
                      {canEdit && (
                        <td className="px-3 py-2">
                          {isEditing ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className="rounded p-1 text-lime-300 hover:bg-emerald-800 disabled:opacity-50"
                                aria-label="Save row changes"
                                title="Save changes"
                                disabled={isSaving}
                                onClick={() => saveRow(row)}
                              >
                                <Save size={14} />
                              </button>
                              <button
                                type="button"
                                className="rounded p-1 text-emerald-100/70 hover:bg-emerald-800 disabled:opacity-50"
                                aria-label="Cancel row editing"
                                disabled={isSaving}
                                onClick={cancelEditing}
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="rounded p-1 text-emerald-100/70 hover:bg-emerald-800 disabled:opacity-50"
                              aria-label="Edit row"
                              title="Edit row"
                              disabled={editingId !== null || savingId !== null}
                              onClick={() => startEditing(row)}
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                }) : (
                  <tr>
                    <td
                      colSpan={fields.length + (canEdit ? 2 : 1)}
                      className="px-3 py-5 text-center text-emerald-100/55"
                    >
                      {isSearching ? 'No matching records.' : 'No records available.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </>
        )}
      </div>
    </section>
  );
}
