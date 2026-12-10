import type { ReactElement } from 'react';
import { WORK_STATUS_LABELS } from '../lib/issueTracking';
import { formatDisplayDate } from '../lib/dateValues';
import type { Freshness, WorkStatusInfo } from '../types/issue';
import './TrackingBadges.css';

export function FreshnessBadge({ freshness }: { freshness: Freshness | undefined }): ReactElement | null {
  if (!freshness) return null;
  const isNew = freshness === 'new';
  return (
    <span
      className={`freshness-badge freshness-badge--${freshness}`}
      title={isNew ? 'Dossier apparu depuis votre dernière visite' : 'Modifié depuis votre dernière consultation'}
    >
      {isNew ? 'Nouveau' : 'Mis à jour'}
    </span>
  );
}

// Statut de suivi partagé + personne qui a pris le dossier en charge.
export function WorkStatusTag({ workStatus }: { workStatus: WorkStatusInfo | null | undefined }): ReactElement {
  if (!workStatus) return <span className="work-status work-status--none">—</span>;
  return (
    <span
      className={`work-status work-status--${workStatus.status.toLowerCase().replace('_', '-')}`}
      title={`${WORK_STATUS_LABELS[workStatus.status]} — ${workStatus.userName}, le ${formatDisplayDate(workStatus.updatedAt)}`}
    >
      <span className="work-status__label">{WORK_STATUS_LABELS[workStatus.status]}</span>
      <span className="work-status__owner">{workStatus.userName}</span>
    </span>
  );
}
