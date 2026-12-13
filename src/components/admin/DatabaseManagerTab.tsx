import React, { useState, useEffect, useCallback } from 'react';
import {
  Database,
  Search,
  RefreshCw,
  FileSpreadsheet,
  Edit3,
  Trash2,
  X,
  ShieldCheck,
  AlertTriangle,
  ArrowUpDown,
  GitFork,
  Table2,
  ChevronLeft,
  ChevronRight,
  Lock,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/apiClient';

interface ColumnMeta {
  name: string;
  type: string;
  relation?: string;
  editable?: boolean;
}

interface TableMeta {
  table: string;
  label: string;
  description: string;
  columns: ColumnMeta[];
  searchColumns: string[];
  editableColumns: string[];
  deletable: boolean;
  defaultSort: string;
  relations: string[];
  rowCount: number;
}

const QUICK_VIEWS: {
  id: string;
  label: string;
  table: string;
  filterField?: string;
  filterValue?: string;
}[] = [
  { id: 'users', label: 'Utilisateurs & Rôles', table: 'profiles' },
  { id: 'clients', label: 'Profils Clients', table: 'clients' },
  { id: 'couriers', label: 'Profils Livreurs', table: 'couriers' },
  {
    id: 'pending_couriers',
    label: 'Demandes d’inscription',
    table: 'couriers',
    filterField: 'status',
    filterValue: 'en_attente',
  },
  { id: 'orders', label: 'Commandes', table: 'orders' },
  {
    id: 'inactive_accounts',
    label: 'Comptes suspendus / inactifs',
    table: 'profiles',
    filterField: 'is_active',
    filterValue: 'false',
  },
];

export const DatabaseManagerTab: React.FC = () => {
  const { currentUser, getAuthToken } = useAuth();

  const [tables, setTables] = useState<TableMeta[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>('profiles');
  const [rows, setRows] = useState<Record<string, any>[]>([]);
  const [totalRows, setTotalRows] = useState<number>(0);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [filterField, setFilterField] = useState('');
  const [filterValue, setFilterValue] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [pageOffset, setPageOffset] = useState(0);
  const pageLimit = 25;

  const [showSchemaPanel, setShowSchemaPanel] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Safe edit modal state
  const [editingRow, setEditingRow] = useState<Record<string, any> | null>(null);
  const [editPatch, setEditPatch] = useState<Record<string, any>>({});
  const [submittingEdit, setSubmittingEdit] = useState(false);

  // Double-confirmed delete modal state
  const [deletingRow, setDeletingRow] = useState<Record<string, any> | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [submittingDelete, setSubmittingDelete] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const token = await getAuthToken();
    if (!token) return;
    setLoadingOverview(true);
    try {
      const res = await apiFetch('/api/admin/db/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.tables)) {
        setTables(data.tables);
      } else {
        setFeedback({ type: 'error', text: data.error || 'Accès refusé à la liste des tables.' });
      }
    } catch {
      setFeedback({ type: 'error', text: 'Impossible de charger les tables autorisées.' });
    } finally {
      setLoadingOverview(false);
    }
  }, [currentUser, getAuthToken]);

  const loadRows = useCallback(async () => {
    if (!currentUser || currentUser.role !== 'admin' || !selectedTable) return;
    const token = await getAuthToken();
    if (!token) return;
    setLoadingRows(true);
    try {
      const params = new URLSearchParams({
        table: selectedTable,
        limit: String(pageLimit),
        offset: String(pageOffset),
        sortBy: sortBy || 'created_at',
        sortDir,
      });
      if (searchTerm.trim()) params.set('search', searchTerm.trim());
      if (filterField && filterValue.trim()) {
        params.set('filterField', filterField);
        params.set('filterValue', filterValue.trim());
      }

      const res = await apiFetch(`/api/admin/db/rows?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setRows(Array.isArray(data.rows) ? data.rows : []);
        setTotalRows(Number(data.total ?? 0));
      } else {
        setFeedback({ type: 'error', text: data.error || 'Lecture des données refusée.' });
        setRows([]);
      }
    } catch {
      setFeedback({ type: 'error', text: 'Erreur réseau lors du chargement des enregistrements.' });
    } finally {
      setLoadingRows(false);
    }
  }, [
    currentUser,
    getAuthToken,
    selectedTable,
    pageLimit,
    pageOffset,
    sortBy,
    sortDir,
    searchTerm,
    filterField,
    filterValue,
  ]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  if (!currentUser || currentUser.role !== 'admin') {
    return (
      <div className="bg-zinc-950 border border-rose-500/40 rounded-3xl p-6 text-center text-rose-200 text-xs space-y-2">
        <Lock className="w-8 h-8 text-rose-400 mx-auto" />
        <p className="font-bold">Accès refusé (403)</p>
        <p>La gestion des données système est réservée exclusivement au rôle Administrateur principal.</p>
      </div>
    );
  }

  const activeMeta = tables.find((t) => t.table === selectedTable) || null;

  const handleSelectTable = (tableName: string, presetFilterField = '', presetFilterValue = '') => {
    const targetMeta = tables.find((t) => t.table === tableName);
    setSelectedTable(tableName);
    setSortBy(targetMeta?.defaultSort || 'created_at');
    setSortDir('desc');
    setFilterField(presetFilterField);
    setFilterValue(presetFilterValue);
    setSearchTerm('');
    setPageOffset(0);
    setFeedback(null);
  };

  const handleExportAuthorizedCsv = async () => {
    const token = await getAuthToken();
    if (!token) return;
    setFeedback(null);
    try {
      const res = await apiFetch(
        `/api/admin/db/export-csv?table=${encodeURIComponent(selectedTable)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setFeedback({ type: 'error', text: err.error || 'Export CSV refusé.' });
        return;
      }
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bko-${selectedTable}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'success',
        text: `Export CSV sécurisé de « ${selectedTable} » téléchargé et journalisé dans audit_logs.`,
      });
    } catch {
      setFeedback({ type: 'error', text: 'Erreur lors de l’export CSV.' });
    }
  };

  const handleOpenEdit = (row: Record<string, any>) => {
    if (!activeMeta || activeMeta.editableColumns.length === 0) return;
    const initial: Record<string, any> = {};
    for (const col of activeMeta.editableColumns) {
      initial[col] = row[col] ?? '';
    }
    setEditingRow(row);
    setEditPatch(initial);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow || !activeMeta) return;
    const token = await getAuthToken();
    if (!token) return;

    setSubmittingEdit(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/db/row', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          table: activeMeta.table,
          id: editingRow.id,
          patch: editPatch,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data.error || 'Mise à jour refusée.' });
      } else {
        setFeedback({
          type: 'success',
          text: `Enregistrement ${editingRow.id} mis à jour sur « ${activeMeta.table} » (action auditée).`,
        });
        setEditingRow(null);
        await loadRows();
        await loadOverview();
      }
    } catch {
      setFeedback({ type: 'error', text: 'Erreur réseau lors de la modification.' });
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingRow || !activeMeta) return;
    if (deleteConfirmText.trim().toUpperCase() !== 'SUPPRIMER') return;

    const token = await getAuthToken();
    if (!token) return;

    setSubmittingDelete(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/db/row', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          table: activeMeta.table,
          id: deletingRow.id,
          confirmDelete: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data.error || 'Suppression refusée.' });
      } else {
        setFeedback({
          type: 'success',
          text: `Enregistrement supprimé de « ${activeMeta.table} » et enregistré dans le journal d’audit.`,
        });
        setDeletingRow(null);
        setDeleteConfirmText('');
        await loadRows();
        await loadOverview();
      }
    } catch {
      setFeedback({ type: 'error', text: 'Erreur réseau lors de la suppression.' });
    } finally {
      setSubmittingDelete(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Security Notice */}
      <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FF4D00]/15 border border-[#FF4D00]/40 flex items-center justify-center text-[#FF4D00] shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">
              Couche Serveur Sécurisée
            </div>
            <h2 className="text-base font-extrabold text-white mt-0.5">
              Gestion de la base de données
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Consultation filtrée des tables autorisées, relations entre entités, édition contrôlée et export CSV audité.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSchemaPanel((v) => !v)}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
              showSchemaPanel
                ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                : 'bg-zinc-900 text-zinc-200 border-zinc-700 hover:bg-zinc-800'
            }`}
          >
            <GitFork className="w-3.5 h-3.5" /> Structure &amp; Relations
          </button>
          <button
            type="button"
            onClick={handleExportAuthorizedCsv}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-emerald-400 border border-zinc-700 rounded-xl text-xs font-bold transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Exporter CSV ({selectedTable})
          </button>
          <button
            type="button"
            onClick={() => {
              void loadOverview();
              void loadRows();
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 rounded-xl text-xs font-bold transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FF4D00] ${loadingRows || loadingOverview ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>
      </div>

      {/* Quick Shortcuts */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mr-1">
          Vues rapides :
        </span>
        {QUICK_VIEWS.map((qv) => {
          const isCurrent =
            selectedTable === qv.table &&
            (qv.filterField || '') === filterField &&
            (qv.filterValue || '') === filterValue;
          return (
            <button
              key={qv.id}
              type="button"
              onClick={() => handleSelectTable(qv.table, qv.filterField || '', qv.filterValue || '')}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                isCurrent
                  ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                  : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-600 hover:text-white'
              }`}
            >
              {qv.label}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-zinc-950 border-emerald-500/50 text-emerald-300'
              : 'bg-zinc-950 border-rose-500/50 text-rose-300'
          }`}
        >
          <span className="font-medium">{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-zinc-400 hover:text-white shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Sidebar: Available Tables */}
        <div className="lg:col-span-3 bg-zinc-950 border border-zinc-800 rounded-3xl p-3.5 space-y-1.5 shadow-xl">
          <div className="px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400 flex items-center justify-between">
            <span>Tables Autorisées ({tables.length})</span>
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="space-y-1 max-h-[520px] overflow-y-auto pr-1">
            {tables.map((t) => (
              <button
                key={t.table}
                type="button"
                onClick={() => handleSelectTable(t.table)}
                className={`w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition ${
                  selectedTable === t.table
                    ? 'bg-[#FF4D00] text-white font-extrabold'
                    : 'text-zinc-300 hover:bg-zinc-900'
                }`}
              >
                <span className="truncate flex items-center gap-2">
                  <Table2 className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  <span className="truncate">{t.table}</span>
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] tabular-nums shrink-0 ${
                    selectedTable === t.table ? 'bg-black/25 text-white' : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  {t.rowCount}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Right Main Area: Filters, Schema Inspector & Data Grid */}
        <div className="lg:col-span-9 space-y-4">
          {/* Schema & Foreign Keys Panel */}
          {showSchemaPanel && activeMeta && (
            <div className="bg-zinc-950 border border-[#FF4D00]/40 rounded-3xl p-5 space-y-3 text-xs shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-extrabold text-white flex items-center gap-2">
                  <GitFork className="w-4 h-4 text-[#FF4D00]" />
                  Structure de « {activeMeta.table} » ({activeMeta.columns.length} colonnes exposées)
                </h3>
                <span className="text-[11px] text-zinc-400">{activeMeta.description}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {activeMeta.columns.map((col) => (
                  <div
                    key={col.name}
                    className="p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-zinc-100 truncate">{col.name}</div>
                      {col.relation && (
                        <div className="text-[10px] text-[#FF4D00] font-mono truncate">
                          FK → {col.relation}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono text-[10px]">
                        {col.type}
                      </span>
                      {col.editable && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                          Éditable
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {activeMeta.relations.length > 0 && (
                <div className="pt-2 border-t border-zinc-800 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-zinc-400">Relations :</span>
                  {activeMeta.relations.map((rel) => (
                    <span
                      key={rel}
                      className="px-2 py-0.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 font-mono text-[11px]"
                    >
                      {rel}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Filter, Search & Sort Toolbar */}
          <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-4 sm:p-5 space-y-3 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  {activeMeta?.label || selectedTable}
                </h3>
                <p className="text-[11px] text-zinc-400 font-mono tabular-nums">
                  {totalRows} enregistrement(s) · Tri : {sortBy} ({sortDir})
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-zinc-300 font-semibold">
                  {activeMeta && activeMeta.editableColumns.length > 0
                    ? `Édition autorisée (${activeMeta.editableColumns.length} ch.)`
                    : 'Lecture seule'}
                </span>
                {activeMeta?.deletable && (
                  <>
                    <span aria-hidden="true" className="text-zinc-600">·</span>
                    <span className="text-[#FF4D00] font-semibold">
                      Suppression avec confirmation
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder="Rechercher dans la table..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setPageOffset(0);
                  }}
                  className="w-full min-h-[40px] pl-8 pr-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white outline-hidden focus:border-[#FF4D00]"
                />
              </div>

              <select
                value={filterField}
                onChange={(e) => {
                  setFilterField(e.target.value);
                  setFilterValue('');
                  setPageOffset(0);
                }}
                aria-label="Colonne à filtrer"
                className="min-h-[40px] px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-zinc-100 outline-hidden focus:border-[#FF4D00]"
              >
                <option value="">Filtrer par colonne...</option>
                {activeMeta?.columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>

              <input
                type="text"
                disabled={!filterField}
                placeholder={filterField ? `Valeur pour ${filterField}...` : 'Choisir une colonne'}
                value={filterValue}
                onChange={(e) => {
                  setFilterValue(e.target.value);
                  setPageOffset(0);
                }}
                className="min-h-[40px] px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white outline-hidden disabled:opacity-50 focus:border-[#FF4D00]"
              />

              <div className="flex items-center gap-1.5">
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  aria-label="Trier par"
                  className="flex-1 min-h-[40px] px-2.5 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-zinc-100 outline-hidden focus:border-[#FF4D00]"
                >
                  {activeMeta?.columns.map((c) => (
                    <option key={c.name} value={c.name}>
                      Tri : {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  title="Inverser l'ordre de tri"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center bg-zinc-900 border border-zinc-700 hover:border-[#FF4D00] rounded-xl text-zinc-200"
                >
                  <ArrowUpDown className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* High-Legibility White Data Grid Table */}
          <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-950 text-zinc-300 border-b border-zinc-800">
                  <tr>
                    {(activeMeta?.columns || []).map((col) => (
                      <th key={col.name} className="py-3 px-3 font-mono whitespace-nowrap font-bold">
                        {col.name}
                      </th>
                    ))}
                    {(Boolean(activeMeta?.editableColumns.length) || activeMeta?.deletable) && (
                      <th className="py-3 px-3 text-right whitespace-nowrap font-bold">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 text-zinc-800">
                  {loadingRows ? (
                    <tr>
                      <td
                        colSpan={(activeMeta?.columns.length || 4) + 1}
                        className="py-8 text-center text-zinc-500 font-medium"
                      >
                        Chargement sécurisé des données...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={(activeMeta?.columns.length || 4) + 1}
                        className="py-8 text-center text-zinc-500"
                      >
                        Aucun enregistrement trouvé avec les filtres actuels.
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => (
                      <tr key={row.id || idx} className="hover:bg-zinc-50">
                        {(activeMeta?.columns || []).map((col) => {
                          const raw = row[col.name];
                          const display =
                            raw === null || raw === undefined
                              ? '—'
                              : typeof raw === 'boolean'
                              ? raw
                                ? 'true'
                                : 'false'
                              : col.type === 'timestamptz'
                              ? new Date(raw).toLocaleString('fr-FR')
                              : typeof raw === 'object'
                              ? JSON.stringify(raw)
                              : String(raw);
                          return (
                            <td
                              key={col.name}
                              title={display}
                              className="py-2.5 px-3 max-w-[200px] truncate font-mono text-[11px] tabular-nums"
                            >
                              {col.name === 'role' || col.name === 'status' ? (
                                <span className="px-2 py-0.5 rounded-md bg-zinc-950 text-[#FF4D00] text-[10px] font-bold">
                                  {display}
                                </span>
                              ) : typeof raw === 'boolean' ? (
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                    raw
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-rose-50 text-rose-700'
                                  }`}
                                >
                                  {display}
                                </span>
                              ) : (
                                display
                              )}
                            </td>
                          );
                        })}

                        {(Boolean(activeMeta?.editableColumns.length) || activeMeta?.deletable) && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {activeMeta && activeMeta.editableColumns.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(row)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-bold transition"
                                >
                                  <Edit3 className="w-3 h-3 text-[#FF4D00]" /> Modifier
                                </button>
                              )}
                              {activeMeta?.deletable && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeletingRow(row);
                                    setDeleteConfirmText('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition"
                                >
                                  <Trash2 className="w-3 h-3" /> Supprimer
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="px-4 py-3 border-t border-zinc-200 bg-zinc-50 flex items-center justify-between text-xs text-zinc-600">
              <span className="font-mono tabular-nums font-semibold">
                Affichage {rows.length > 0 ? pageOffset + 1 : 0} – {pageOffset + rows.length} sur {totalRows}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pageOffset === 0}
                  onClick={() => setPageOffset((o) => Math.max(0, o - pageLimit))}
                  className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white border border-zinc-300 disabled:opacity-40 hover:border-zinc-950 text-zinc-900 font-bold"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Précédent
                </button>
                <button
                  type="button"
                  disabled={pageOffset + pageLimit >= totalRows}
                  onClick={() => setPageOffset((o) => o + pageLimit)}
                  className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white border border-zinc-300 disabled:opacity-40 hover:border-zinc-950 text-zinc-900 font-bold"
                >
                  Suivant <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Safe Edit Modal */}
      {editingRow && activeMeta && (
        <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl"
          >
            <div className="bg-zinc-950 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold">
                  Modifier l’enregistrement ({activeMeta.table})
                </h3>
                <p className="text-[11px] text-zinc-400 font-mono">ID : {editingRow.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 max-h-[60vh] overflow-y-auto text-xs">
              {activeMeta.editableColumns.map((col) => {
                const colMeta = activeMeta.columns.find((c) => c.name === col);
                const val = editPatch[col];
                return (
                  <div key={col} className="space-y-1">
                    <label className="font-mono font-bold text-zinc-700 block">{col}</label>
                    {colMeta?.type === 'boolean' ? (
                      <select
                        value={String(Boolean(val))}
                        onChange={(e) =>
                          setEditPatch((p) => ({ ...p, [col]: e.target.value === 'true' }))
                        }
                        className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950"
                      >
                        <option value="true">true (Actif)</option>
                        <option value="false">false (Inactif)</option>
                      </select>
                    ) : colMeta?.type === 'numeric' ? (
                      <input
                        type="number"
                        value={val ?? 0}
                        onChange={(e) =>
                          setEditPatch((p) => ({ ...p, [col]: Number(e.target.value) }))
                        }
                        className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 font-mono"
                      />
                    ) : (
                      <input
                        type="text"
                        value={val ?? ''}
                        onChange={(e) => setEditPatch((p) => ({ ...p, [col]: e.target.value }))}
                        className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-zinc-200 bg-zinc-50">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="min-h-[40px] px-3 py-2 text-xs font-bold text-zinc-600 hover:text-zinc-950"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submittingEdit}
                className="min-h-[40px] px-4 py-2 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white text-xs font-extrabold rounded-xl"
              >
                {submittingEdit ? 'Enregistrement...' : 'Enregistrer (Audité)'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Double-Confirmed Delete Modal */}
      {deletingRow && activeMeta && (
        <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmDelete}
            className="bg-white text-zinc-950 border border-rose-200 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl"
          >
            <div className="bg-zinc-950 text-white px-5 py-4 flex items-center gap-3">
              <AlertTriangle className="w-6 h-6 shrink-0 text-rose-400" />
              <div>
                <h3 className="text-sm font-extrabold">Confirmation de suppression</h3>
                <p className="text-[11px] text-zinc-400 font-mono">
                  Table : {activeMeta.table} · ID : {deletingRow.id}
                </p>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-zinc-700 leading-relaxed">
                Cette action est définitive et sera consignée dans le journal d’audit. Pour confirmer, saisissez{' '}
                <strong className="text-rose-600 font-mono">SUPPRIMER</strong> ci-dessous.
              </p>

              <input
                type="text"
                required
                autoFocus
                placeholder="Tapez SUPPRIMER"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 font-mono text-xs outline-hidden focus:border-rose-500"
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingRow(null)}
                  className="min-h-[40px] px-3 py-2 text-xs font-bold text-zinc-600 hover:text-zinc-950"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submittingDelete || deleteConfirmText.trim().toUpperCase() !== 'SUPPRIMER'}
                  className="min-h-[40px] px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-extrabold rounded-xl"
                >
                  {submittingDelete ? 'Suppression...' : 'Confirmer la suppression'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
