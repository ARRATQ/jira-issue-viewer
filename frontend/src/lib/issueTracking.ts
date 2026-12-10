import type { IssueSummary, WorkStatus } from '../types/issue';

export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  TODO: 'À traiter',
  IN_PROGRESS: 'En cours',
  DONE: 'Traité',
};

export const WORK_STATUSES: readonly WorkStatus[] = ['TODO', 'IN_PROGRESS', 'DONE'];

// Filtre « Suivi » du tableau. Valeurs lisibles car écrites dans l'URL
// (?suivi=nouveaux) ; les statuts de suivi gardent leur code.
export const TRACKING_FILTERS = {
  changed: 'nouveaux',
  mine: 'moi',
  notDone: 'non-traites',
  none: 'sans-suivi',
} as const;

export const TRACKING_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: TRACKING_FILTERS.changed, label: 'Nouveaux ou mis à jour' },
  { value: TRACKING_FILTERS.mine, label: 'Pris en charge par moi' },
  { value: TRACKING_FILTERS.notDone, label: 'Non traités' },
  { value: TRACKING_FILTERS.none, label: 'Sans suivi' },
  ...WORK_STATUSES.map((status) => ({ value: status, label: WORK_STATUS_LABELS[status] })),
];

export function trackingFilterLabel(value: string): string {
  return TRACKING_FILTER_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

export function isChanged(issue: IssueSummary): boolean {
  return Boolean(issue.tracking?.freshness);
}

export function matchesTrackingFilter(issue: IssueSummary, filter: string, userId: string | undefined): boolean {
  if (!filter) return true;
  const workStatus = issue.tracking?.workStatus ?? null;
  switch (filter) {
    case TRACKING_FILTERS.changed:
      return isChanged(issue);
    case TRACKING_FILTERS.mine:
      return workStatus !== null && workStatus.userId === userId;
    case TRACKING_FILTERS.notDone:
      return workStatus?.status !== 'DONE';
    case TRACKING_FILTERS.none:
      return workStatus === null;
    default:
      return workStatus?.status === filter;
  }
}

// Valeur triable de la colonne « Suivi » : statut puis personne.
export function workStatusSortValue(issue: IssueSummary): string | null {
  const workStatus = issue.tracking?.workStatus;
  if (!workStatus) return null;
  return `${WORK_STATUSES.indexOf(workStatus.status)} ${workStatus.userName}`;
}
