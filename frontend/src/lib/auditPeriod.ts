// Filtre temporel du journal d'audit : l'administrateur choisit des jours
// (heure locale), l'API attend des instants ISO 8601, bornes incluses.

export interface AuditPeriod {
  from: string; // AAAA-MM-JJ, vide = pas de borne
  to: string;
}

export interface AuditPeriodBounds {
  from?: string;
  to?: string;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function toDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Début du jour « from » et fin du jour « to », en heure locale.
export function periodBounds(period: AuditPeriod): AuditPeriodBounds {
  return {
    ...(period.from ? { from: new Date(`${period.from}T00:00:00`).toISOString() } : {}),
    ...(period.to ? { to: new Date(`${period.to}T23:59:59.999`).toISOString() } : {}),
  };
}

export function isPeriodInverted(period: AuditPeriod): boolean {
  return Boolean(period.from && period.to && period.from > period.to);
}

export type PeriodPreset = 'today' | '7d' | '30d' | 'month' | 'prev-month';

export const PERIOD_PRESETS: { id: PeriodPreset; label: string }[] = [
  { id: 'today', label: "Aujourd'hui" },
  { id: '7d', label: '7 derniers jours' },
  { id: '30d', label: '30 derniers jours' },
  { id: 'month', label: 'Ce mois-ci' },
  { id: 'prev-month', label: 'Mois précédent' },
];

export function presetPeriod(preset: PeriodPreset, now: Date = new Date()): AuditPeriod {
  const today = toDateInput(now);
  const daysAgo = (n: number): string =>
    toDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case '7d':
      return { from: daysAgo(6), to: today };
    case '30d':
      return { from: daysAgo(29), to: today };
    case 'month':
      return { from: toDateInput(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
    case 'prev-month':
      return {
        from: toDateInput(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        to: toDateInput(new Date(now.getFullYear(), now.getMonth(), 0)),
      };
  }
}

// Nom du fichier exporté, avec les jours choisis (heure locale).
export function auditExportFileName(period: AuditPeriod, extension: string, now: Date = new Date()): string {
  return `journal-audit-${period.from || 'debut'}_${period.to || toDateInput(now)}.${extension}`;
}
