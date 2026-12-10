import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminAuditLogs } from '../src/pages/admin/AdminAuditLogs';

vi.mock('../src/lib/apiClient', () => ({
  apiFetch: vi.fn(),
  apiFetchBlob: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

import { apiFetch, apiFetchBlob } from '../src/lib/apiClient';

const LOG = {
  id: 'l1',
  userId: 'u1',
  action: 'LOGIN',
  entityType: null,
  entityKey: null,
  details: null,
  ipAddress: '10.0.0.1',
  createdAt: '2026-11-15T12:00:00.000Z',
  user: { email: 'jane@example.com', name: 'Jane' },
};

function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiFetch).mockResolvedValue({ items: [LOG], total: 1, page: 1, pageSize: 25 });
  vi.mocked(apiFetchBlob).mockResolvedValue(new Blob(['x']));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

describe('AdminAuditLogs — date filters and export', () => {
  it('sends the chosen period to the list and to the CSV export', async () => {
    renderWithProviders(<AdminAuditLogs />);
    await screen.findByText('jane@example.com');

    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2026-11-10' } });
    fireEvent.change(screen.getByLabelText('Au'), { target: { value: '2026-11-30' } });

    const from = encodeURIComponent(new Date(2026, 10, 10).toISOString());
    const to = encodeURIComponent(new Date(2026, 10, 30, 23, 59, 59, 999).toISOString());
    await waitFor(() =>
      expect(apiFetch).toHaveBeenLastCalledWith(expect.stringContaining(`from=${from}&to=${to}`)),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Exporter en CSV' }));
    await waitFor(() => expect(apiFetchBlob).toHaveBeenCalledTimes(1));
    const path = vi.mocked(apiFetchBlob).mock.calls[0][0];
    expect(path).toContain('/api/admin/audit-logs/export?');
    expect(path).toContain(`from=${from}`);
    expect(path).toContain(`to=${to}`);
    expect(path).toContain('format=csv');
  });

  it('fills the dates from a preset and exports as JSON', async () => {
    renderWithProviders(<AdminAuditLogs />);
    await screen.findByText('jane@example.com');

    fireEvent.click(screen.getByRole('button', { name: "Aujourd'hui" }));
    expect((screen.getByLabelText('Du') as HTMLInputElement).value).not.toBe('');
    expect((screen.getByLabelText('Au') as HTMLInputElement).value).toBe(
      (screen.getByLabelText('Du') as HTMLInputElement).value,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Exporter en JSON' }));
    await waitFor(() => expect(apiFetchBlob).toHaveBeenCalledWith(expect.stringContaining('format=json')));
  });

  it('blocks the export when the start date is after the end date', async () => {
    renderWithProviders(<AdminAuditLogs />);
    await screen.findByText('jane@example.com');

    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Au'), { target: { value: '2026-11-01' } });

    expect(await screen.findByText('La date de début doit précéder la date de fin.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Exporter en CSV' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
