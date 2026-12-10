import { prisma } from '../lib/prisma';

// Suivi des dossiers :
// - fraîcheur (privée) : « Nouveau » / « Mis à jour » depuis la dernière
//   consultation du dossier par l'utilisateur ;
// - statut de traitement (partagé) : À traiter / En cours / Traité, avec la
//   personne qui l'a pris en charge.

export const WORK_STATUSES = ['TODO', 'IN_PROGRESS', 'DONE'] as const;
export type WorkStatusValue = (typeof WORK_STATUSES)[number];

export type Freshness = 'new' | 'updated' | null;

export interface WorkStatusInfo {
  status: WorkStatusValue;
  userId: string;
  userName: string;
  updatedAt: string;
}

export interface IssueTracking {
  freshness: Freshness;
  lastSeenAt: string | null;
  workStatus: WorkStatusInfo | null;
}

// Garde-fou : « tout marquer comme lu » porte au plus sur une liste chargée,
// elle-même plafonnée côté Jira.
export const MAX_KEYS_PER_REQUEST = 10_000;

export function isWorkStatus(value: unknown): value is WorkStatusValue {
  return typeof value === 'string' && (WORK_STATUSES as readonly string[]).includes(value);
}

function toTime(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

// Un changement compte s'il est postérieur à la référence : la dernière
// consultation si le dossier a déjà été ouvert, sinon le début du suivi de
// l'utilisateur. Le statut de traitement changé par un collègue compte comme
// une modification ; celui que l'utilisateur a changé lui-même, non.
export function computeFreshness(input: {
  created: string | null;
  updated: string | null;
  lastSeenAt: Date | null;
  trackingSince: Date;
  colleagueStatusChangeAt: Date | null;
}): Freshness {
  const updated = Math.max(toTime(input.updated) ?? 0, toTime(input.colleagueStatusChangeAt) ?? 0);
  if (input.lastSeenAt) return updated > input.lastSeenAt.getTime() ? 'updated' : null;
  const since = input.trackingSince.getTime();
  const created = toTime(input.created);
  if (created !== null && created > since) return 'new';
  return updated > since ? 'updated' : null;
}

// Fixé paresseusement au premier chargement d'une liste après la mise en
// service : on ne signale pas comme « nouveaux » tous les dossiers existants.
export async function ensureTrackingSince(userId: string, now = new Date()): Promise<Date> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { trackingSince: true } });
  if (user?.trackingSince) return user.trackingSince;
  if (user) await prisma.user.update({ where: { id: userId }, data: { trackingSince: now } });
  return now;
}

function toWorkStatusInfo(row: {
  status: string;
  userId: string;
  updatedAt: Date;
  user: { name: string } | null;
}): WorkStatusInfo {
  return {
    status: row.status as WorkStatusValue,
    userId: row.userId,
    userName: row.user?.name ?? '—',
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function loadTracking<T extends { key: string; created: string | null; updated: string | null }>(
  userId: string,
  issues: T[],
): Promise<Map<string, IssueTracking>> {
  const keys = issues.map((issue) => issue.key);
  const result = new Map<string, IssueTracking>();
  if (keys.length === 0) return result;

  const trackingSince = await ensureTrackingSince(userId);
  const [views, statuses] = await Promise.all([
    prisma.issueView.findMany({ where: { userId, issueKey: { in: keys } } }),
    prisma.issueWorkStatus.findMany({
      where: { issueKey: { in: keys } },
      include: { user: { select: { name: true } } },
    }),
  ]);
  const seenByKey = new Map(views.map((v) => [v.issueKey, v.lastSeenAt]));
  const statusByKey = new Map(statuses.map((s) => [s.issueKey, s]));

  for (const issue of issues) {
    const lastSeenAt = seenByKey.get(issue.key) ?? null;
    const status = statusByKey.get(issue.key);
    result.set(issue.key, {
      freshness: computeFreshness({
        created: issue.created,
        updated: issue.updated,
        lastSeenAt,
        trackingSince,
        colleagueStatusChangeAt: status && status.userId !== userId ? status.updatedAt : null,
      }),
      lastSeenAt: lastSeenAt?.toISOString() ?? null,
      workStatus: status ? toWorkStatusInfo(status) : null,
    });
  }
  return result;
}

export async function markSeen(userId: string, issueKeys: string[], at = new Date()): Promise<void> {
  const keys = [...new Set(issueKeys)];
  if (keys.length === 0) return;
  // Suppression + insertion groupées plutôt qu'un upsert par dossier : deux
  // requêtes quel que soit le nombre de dossiers marqués.
  await prisma.$transaction([
    prisma.issueView.deleteMany({ where: { userId, issueKey: { in: keys } } }),
    prisma.issueView.createMany({ data: keys.map((issueKey) => ({ userId, issueKey, lastSeenAt: at })) }),
  ]);
}

// null retire le suivi du dossier. La personne qui change le statut devient
// celle qui l'a « pris en charge ».
export async function setWorkStatus(
  issueKey: string,
  userId: string,
  status: WorkStatusValue | null,
): Promise<WorkStatusInfo | null> {
  if (status === null) {
    await prisma.issueWorkStatus.deleteMany({ where: { issueKey } });
    return null;
  }
  const row = await prisma.issueWorkStatus.upsert({
    where: { issueKey },
    create: { issueKey, status, userId },
    update: { status, userId },
    include: { user: { select: { name: true } } },
  });
  return toWorkStatusInfo(row);
}
