import { describe, it, expect } from 'vitest';
import { auditExportFileName, isPeriodInverted, periodBounds, presetPeriod } from '../src/lib/auditPeriod';

describe('auditPeriod', () => {
  it('turns local days into inclusive ISO bounds (start and end of day)', () => {
    const bounds = periodBounds({ from: '2026-11-10', to: '2026-11-30' });
    expect(new Date(bounds.from!).getTime()).toBe(new Date(2026, 10, 10, 0, 0, 0, 0).getTime());
    expect(new Date(bounds.to!).getTime()).toBe(new Date(2026, 10, 30, 23, 59, 59, 999).getTime());
  });

  it('omits empty bounds', () => {
    expect(periodBounds({ from: '', to: '' })).toEqual({});
    expect(Object.keys(periodBounds({ from: '2026-01-01', to: '' }))).toEqual(['from']);
  });

  it('detects an inverted period', () => {
    expect(isPeriodInverted({ from: '2026-12-01', to: '2026-11-01' })).toBe(true);
    expect(isPeriodInverted({ from: '2026-11-01', to: '2026-11-01' })).toBe(false);
    expect(isPeriodInverted({ from: '2026-11-01', to: '' })).toBe(false);
  });

  it('computes presets relative to today', () => {
    const now = new Date(2026, 11, 10, 15, 0);
    expect(presetPeriod('today', now)).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(presetPeriod('7d', now)).toEqual({ from: '2026-12-04', to: '2026-12-10' });
    expect(presetPeriod('30d', now)).toEqual({ from: '2026-11-11', to: '2026-12-10' });
    expect(presetPeriod('month', now)).toEqual({ from: '2026-12-01', to: '2026-12-10' });
    expect(presetPeriod('prev-month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetPeriod('prev-month', new Date(2026, 0, 5))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('names the export file after the chosen days', () => {
    const now = new Date(2026, 11, 10);
    expect(auditExportFileName({ from: '2026-11-01', to: '2026-11-30' }, 'csv', now)).toBe(
      'journal-audit-2026-11-01_2026-11-30.csv',
    );
    expect(auditExportFileName({ from: '', to: '' }, 'json', now)).toBe('journal-audit-debut_2026-12-10.json');
  });
});
