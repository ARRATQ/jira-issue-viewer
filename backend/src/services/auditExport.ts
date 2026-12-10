import type { Prisma } from '@prisma/client';

// Nombre maximal d'entrées dans un export : au-delà, on demande à
// l'administrateur de réduire la période plutôt que de saturer la mémoire.
export const MAX_AUDIT_EXPORT_ROWS = 50_000;

export type AuditExportFormat = 'csv' | 'json';

export class AuditFilterError extends Error {}

export interface AuditLogQuery {
  userId?: string;
  action?: string;
  from?: string;
  to?: string;
}

function parseDate(value: string, label: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new AuditFilterError(`Date ${label} invalide`);
  return date;
}

// Construit le filtre Prisma commun à la liste paginée et à l'export.
// `from` et `to` sont des instants ISO 8601, bornes incluses.
export function buildAuditWhere(query: AuditLogQuery): Prisma.AuditLogWhereInput {
  const { userId, action, from, to } = query;
  const gte = from ? parseDate(from, 'de début') : undefined;
  const lte = to ? parseDate(to, 'de fin') : undefined;
  if (gte && lte && gte > lte) {
    throw new AuditFilterError('La date de début doit précéder la date de fin');
  }
  return {
    ...(userId ? { userId } : {}),
    ...(action ? { action } : {}),
    ...(gte || lte ? { createdAt: { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } } : {}),
  };
}

export interface ExportableAuditLog {
  id: string;
  userId: string;
  action: string;
  entityType: string | null;
  entityKey: string | null;
  details: unknown;
  ipAddress: string | null;
  createdAt: Date;
  user?: { email: string; name: string } | null;
}

// Séparateur ";" + BOM UTF-8 : ce qu'Excel en locale française ouvre
// directement, accents compris (même convention que l'export des issues).
const SEPARATOR = ';';
const LINE_BREAK = '\r\n';
const BOM = '﻿';
const HEADERS = ['Date (UTC)', 'Utilisateur', 'Nom', 'Action', 'Type d’entité', 'Entité', 'IP', 'Détails'];

// Une cellule commençant par l'un de ces caractères serait évaluée comme une
// formule par le tableur (injection CSV) : on la préfixe d'une apostrophe.
const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[";\r\n]/;

function toCell(value: string | null | undefined): string {
  if (value === null || value === undefined) return '';
  const safe = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildAuditLogsCsv(logs: ExportableAuditLog[]): string {
  const rows = logs.map((log) =>
    [
      log.createdAt.toISOString(),
      log.user?.email ?? log.userId,
      log.user?.name ?? '',
      log.action,
      log.entityType,
      log.entityKey,
      log.ipAddress,
      log.details === null || log.details === undefined ? '' : JSON.stringify(log.details),
    ]
      .map(toCell)
      .join(SEPARATOR),
  );
  return BOM + [HEADERS.map(toCell).join(SEPARATOR), ...rows].join(LINE_BREAK);
}

export function buildAuditLogsJson(logs: ExportableAuditLog[]): string {
  return JSON.stringify(
    logs.map((log) => ({
      id: log.id,
      createdAt: log.createdAt.toISOString(),
      userId: log.userId,
      userEmail: log.user?.email ?? null,
      userName: log.user?.name ?? null,
      action: log.action,
      entityType: log.entityType,
      entityKey: log.entityKey,
      ipAddress: log.ipAddress,
      details: log.details ?? null,
    })),
    null,
    2,
  );
}

// Nom de fichier lisible : journal-audit-<début>_<fin>.<ext>, dates au format AAAA-MM-JJ.
export function auditExportFileName(format: AuditExportFormat, from?: string, to?: string, now: Date = new Date()): string {
  const day = (d: Date): string => d.toISOString().slice(0, 10);
  const start = from ? day(new Date(from)) : 'debut';
  const end = to ? day(new Date(to)) : day(now);
  return `journal-audit-${start}_${end}.${format}`;
}
