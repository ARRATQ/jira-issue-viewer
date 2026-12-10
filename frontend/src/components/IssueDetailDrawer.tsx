import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { Drawer } from './Drawer';
import { AttachmentItem } from './AttachmentItem';
import { AttachmentsZipButton } from './AttachmentsZipButton';
import { useAuth } from '../hooks/useAuth';
import { useQueryIssue } from '../hooks/useQueries';
import { ApiError } from '../lib/apiClient';
import { groupIssueFields } from '../lib/issueFieldGroups';
import { formatFieldValue } from '../lib/formatFieldValue';
import { formatDisplayDate } from '../lib/dateValues';
import { WORK_STATUS_LABELS, WORK_STATUSES } from '../lib/issueTracking';
import { markCachedSeen, useSetWorkStatus } from '../hooks/useIssueTracking';
import type { QueryTab } from '../types/query';
import type { IssueTracking, WorkStatus } from '../types/issue';
import './IssueDetailDrawer.css';

interface IssueDetailDrawerProps {
  queryId: string;
  tabs: QueryTab[];
  autresVisibleToUser: boolean;
  issueKey: string | null;
  // Suivi du dossier tel que connu de la liste (statut partagé, fraîcheur).
  tracking?: IssueTracking | null;
  isExpanded: boolean;
  onClose: () => void;
  onToggleExpand: () => void;
}

export function IssueDetailDrawer({
  queryId,
  tabs,
  autresVisibleToUser,
  issueKey,
  tracking,
  isExpanded,
  onClose,
  onToggleExpand,
}: IssueDetailDrawerProps): ReactElement {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error } = useQueryIssue(queryId, issueKey ?? '');
  const loadedKey = data?.key;
  // Le backend enregistre la consultation en servant la fiche : on retire le
  // badge « Nouveau / Mis à jour » de la liste sans la recharger.
  useEffect(() => {
    if (loadedKey) markCachedSeen(queryClient, [loadedKey]);
  }, [loadedKey, queryClient]);
  const groups = useMemo(() => {
    const allGroups = groupIssueFields(data?.fields ?? [], tabs, autresVisibleToUser);
    if (user?.role === 'ADMIN') return allGroups;
    // La visibilité par rôle est désormais pilotée par la config de la requête :
    // chaque onglet (et "Autres") porte son propre `visibleToUser`.
    return allGroups.filter((g) => g.visibleToUser);
  }, [data?.fields, tabs, autresVisibleToUser, user?.role]);
  const [activeTab, setActiveTab] = useState(groups[0]?.id ?? '');

  const currentTabId = groups.some((g) => g.id === activeTab) ? activeTab : (groups[0]?.id ?? '');
  const currentGroup = groups.find((g) => g.id === currentTabId);

  // USER ne voit que les pièces jointes déposées par le rapporteur du
  // ticket ; ADMIN garde la visibilité complète.
  const visibleAttachments = useMemo(() => {
    if (!data) return [];
    if (user?.role === 'ADMIN') return data.attachments;
    return data.attachments.filter((a) => a.authorId !== null && a.authorId === data.reporterId);
  }, [data, user?.role]);

  return (
    <Drawer
      isOpen={issueKey !== null}
      isExpanded={isExpanded}
      onClose={onClose}
      onToggleExpand={onToggleExpand}
      title={issueKey ?? ''}
    >
      {isLoading && <p>Chargement de {issueKey}…</p>}

      {isError && (
        <p role="alert" className="issue-detail-drawer__error">
          {error instanceof ApiError ? error.message : `Erreur de chargement de ${issueKey}`}
        </p>
      )}

      {data && (
        <div className="issue-detail-drawer">
          <header className="issue-detail-drawer__header">
            <h2>{data.summary}</h2>
            <p className="issue-detail-drawer__meta">
              <span>Statut : {data.status ?? '—'}</span>
              <span>Type : {data.issueType ?? '—'}</span>
              <span>Pièces jointes : {visibleAttachments.length}</span>
            </p>
            <WorkStatusControl issueKey={data.key} tracking={tracking ?? null} currentUserId={user?.id} />
          </header>

          <nav className="issue-detail-drawer__tabs" aria-label="Sections de la fiche ticket">
            {groups.map((group) => (
              <button
                key={group.id}
                type="button"
                className={group.id === currentTabId ? 'is-active' : ''}
                onClick={() => setActiveTab(group.id)}
                disabled={group.fields.length === 0}
              >
                {group.label}
              </button>
            ))}
          </nav>

          <div className="issue-detail-drawer__fields">
            {!currentGroup || currentGroup.fields.length === 0 ? (
              <p className="issue-detail-drawer__empty">Aucun champ renseigné dans cette section.</p>
            ) : (
              currentGroup.fields.map((field) => (
                <div key={field.id} className="field-row">
                  <span className="field-row__label">{field.name}</span>
                  <span className="field-row__value">{formatFieldValue(field.value)}</span>
                </div>
              ))
            )}
          </div>

          <section className="issue-detail-drawer__attachments">
            <div className="issue-detail-drawer__attachments-header">
              <h3>
                Pièces jointes <span className="issue-detail-drawer__count">{visibleAttachments.length}</span>
              </h3>
              {visibleAttachments.length > 1 && (
                <AttachmentsZipButton queryId={queryId} issueKey={data.key} count={visibleAttachments.length} />
              )}
            </div>
            {visibleAttachments.length === 0 ? (
              <p>Aucune pièce jointe.</p>
            ) : (
              <ul>
                {visibleAttachments.map((attachment) => (
                  <AttachmentItem key={attachment.id} queryId={queryId} issueKey={data.key} attachment={attachment} />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}

// Statut de suivi partagé : le choisir revient à prendre le dossier en charge.
function WorkStatusControl({
  issueKey,
  tracking,
  currentUserId,
}: {
  issueKey: string;
  tracking: IssueTracking | null;
  currentUserId: string | undefined;
}): ReactElement {
  const setWorkStatus = useSetWorkStatus(issueKey);
  const workStatus = tracking?.workStatus ?? null;
  const owner = workStatus ? (workStatus.userId === currentUserId ? 'vous' : workStatus.userName) : null;

  return (
    <div className="issue-detail-drawer__tracking">
      <label>
        Suivi
        <select
          value={workStatus?.status ?? ''}
          disabled={setWorkStatus.isPending}
          onChange={(e) => setWorkStatus.mutate((e.target.value || null) as WorkStatus | null)}
        >
          <option value="">— Aucun —</option>
          {WORK_STATUSES.map((status) => (
            <option key={status} value={status}>
              {WORK_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </label>
      {workStatus && owner && (
        <span className="issue-detail-drawer__tracking-owner">
          Pris en charge par <strong>{owner}</strong> le {formatDisplayDate(workStatus.updatedAt)}
        </span>
      )}
      {setWorkStatus.isError && (
        <span role="alert" className="issue-detail-drawer__error">
          {setWorkStatus.error instanceof ApiError ? setWorkStatus.error.message : "Le suivi n'a pas pu être enregistré"}
        </span>
      )}
    </div>
  );
}
