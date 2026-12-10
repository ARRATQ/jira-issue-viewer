import { useState } from 'react';
import type { ReactElement } from 'react';
import { exportAuditLogs, useAuditLogs, type AuditExportFormat } from '../../hooks/useAdmin';
import { ApiError } from '../../lib/apiClient';
import {
  PERIOD_PRESETS,
  auditExportFileName,
  isPeriodInverted,
  periodBounds,
  presetPeriod,
  type AuditPeriod,
} from '../../lib/auditPeriod';
import './AdminAuditLogs.css';

const ACTIONS = [
  'LOGIN',
  'LOGIN_FAILED',
  'VIEW_LIST',
  'VIEW_ISSUE',
  'SET_WORK_STATUS',
  'DOWNLOAD_ATTACHMENT',
  'DOWNLOAD_ATTACHMENTS_ZIP',
  'EXPORT_ATTACHMENTS',
  'UPDATE_CONFIG',
  'CREATE_USER',
  'UPDATE_USER',
  'DEACTIVATE_USER',
  'RESET_PASSWORD',
  'CHANGE_PASSWORD',
  'SAVE_QUERY',
  'DELETE_QUERY',
  'EXPORT_AUDIT_LOGS',
];

const EMPTY_PERIOD: AuditPeriod = { from: '', to: '' };

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function AdminAuditLogs(): ReactElement {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [period, setPeriod] = useState<AuditPeriod>(EMPTY_PERIOD);
  const [exporting, setExporting] = useState<AuditExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const inverted = isPeriodInverted(period);
  // Une période inversée n'est pas envoyée : on garde le dernier résultat valide.
  const bounds = inverted ? {} : periodBounds(period);
  const filters = { action: action || undefined, ...bounds };
  const { data, isLoading, isError, error, isFetching } = useAuditLogs({ page, ...filters });

  const changePeriod = (next: AuditPeriod) => {
    setPeriod(next);
    setPage(1);
    setExportError(null);
  };

  const handleExport = async (format: AuditExportFormat) => {
    setExporting(format);
    setExportError(null);
    try {
      const blob = await exportAuditLogs(filters, format);
      downloadBlob(blob, auditExportFileName(period, format));
    } catch (err) {
      setExportError(err instanceof ApiError ? err.message : "L'export du journal a échoué");
    } finally {
      setExporting(null);
    }
  };

  if (isLoading) return <p>Chargement du journal d&rsquo;audit…</p>;
  if (isError) {
    return (
      <p role="alert" className="admin-audit-logs__error">
        {error instanceof ApiError ? error.message : "Erreur de chargement du journal d'audit"}
      </p>
    );
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const total = data?.total ?? 0;

  return (
    <div className="admin-audit-logs">
      <h1>Journal d&rsquo;audit</h1>

      <div className="admin-audit-logs__filters">
        <div className="admin-audit-logs__field">
          <label htmlFor="action-filter">Action</label>
          <select
            id="action-filter"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Toutes</option>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        <div className="admin-audit-logs__field">
          <label htmlFor="audit-from">Du</label>
          <input
            id="audit-from"
            type="date"
            value={period.from}
            max={period.to || undefined}
            onChange={(e) => changePeriod({ ...period, from: e.target.value })}
          />
        </div>

        <div className="admin-audit-logs__field">
          <label htmlFor="audit-to">Au</label>
          <input
            id="audit-to"
            type="date"
            value={period.to}
            min={period.from || undefined}
            onChange={(e) => changePeriod({ ...period, to: e.target.value })}
          />
        </div>

        {(period.from || period.to) && (
          <button type="button" className="admin-audit-logs__link" onClick={() => changePeriod(EMPTY_PERIOD)}>
            Effacer les dates
          </button>
        )}
      </div>

      <div className="admin-audit-logs__presets" role="group" aria-label="Périodes prédéfinies">
        {PERIOD_PRESETS.map((p) => (
          <button key={p.id} type="button" onClick={() => changePeriod(presetPeriod(p.id))}>
            {p.label}
          </button>
        ))}
      </div>

      {inverted && (
        <p role="alert" className="admin-audit-logs__error">
          La date de début doit précéder la date de fin.
        </p>
      )}

      <div className="admin-audit-logs__toolbar">
        <span className="admin-audit-logs__count" aria-live="polite">
          {total} entrée{total > 1 ? 's' : ''}
          {isFetching ? ' · mise à jour…' : ''}
        </span>
        <div className="admin-audit-logs__export">
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            disabled={exporting !== null || inverted || total === 0}
          >
            {exporting === 'csv' ? 'Export…' : 'Exporter en CSV'}
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            disabled={exporting !== null || inverted || total === 0}
          >
            {exporting === 'json' ? 'Export…' : 'Exporter en JSON'}
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="admin-audit-logs__error">
          {exportError}
        </p>
      )}

      <div className="table-scroll">
        <table className="admin-audit-logs__table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Utilisateur</th>
              <th>Action</th>
              <th>Entité</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((log) => (
              <tr key={log.id}>
                <td>{new Date(log.createdAt).toLocaleString('fr-FR')}</td>
                <td>{log.user?.email ?? log.userId}</td>
                <td>{log.action}</td>
                <td>
                  {log.entityType ? `${log.entityType}${log.entityKey ? ` · ${log.entityKey}` : ''}` : '—'}
                </td>
                <td>{log.ipAddress ?? '—'}</td>
              </tr>
            ))}
            {data?.items.length === 0 && (
              <tr>
                <td colSpan={5} className="admin-audit-logs__empty">
                  Aucune entrée pour ces filtres.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="admin-audit-logs__pagination">
        <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
          Précédent
        </button>
        <span>
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          disabled={page >= totalPages}
        >
          Suivant
        </button>
      </div>
    </div>
  );
}
