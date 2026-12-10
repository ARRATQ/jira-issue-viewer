import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiFetchBlob } from '../lib/apiClient';
import type { AdminUser, AuditLogsResponse, Branding, PublicConfig } from '../types/admin';

export function useAdminConfig() {
  return useQuery({
    queryKey: ['admin', 'config'],
    queryFn: () => apiFetch<PublicConfig>('/api/admin/config'),
  });
}

export interface UpdateConfigInput {
  jiraUrl?: string;
  jql?: string;
  pat?: string;
  tlsRejectUnauthorized?: boolean;
}

export function useUpdateConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateConfigInput) =>
      apiFetch<PublicConfig>('/api/admin/config', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (data) => {
      queryClient.setQueryData(['admin', 'config'], data);
      // La liste des issues dépend du JQL global : elle doit être rafraîchie.
      void queryClient.invalidateQueries({ queryKey: ['issues'] });
    },
  });
}

export interface UpdateBrandingInput {
  appName?: string;
  logoDataUrl?: string | null;
  confidentialityNotice?: string;
}

export function useUpdateBranding() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateBrandingInput) =>
      apiFetch<Branding>('/api/admin/branding', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (data) => {
      queryClient.setQueryData(['branding'], data);
    },
  });
}

export function useAdminUsers() {
  return useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => apiFetch<{ users: AdminUser[] }>('/api/admin/users'),
  });
}

export interface CreateUserInput {
  email: string;
  name: string;
  password: string;
  role: 'ADMIN' | 'USER';
  mustChangePassword?: boolean;
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateUserInput) =>
      apiFetch<AdminUser>('/api/admin/users', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }),
  });
}

export interface UpdateUserInput {
  id: string;
  email?: string;
  name?: string;
  role?: 'ADMIN' | 'USER';
  active?: boolean;
  password?: string;
  mustChangePassword?: boolean;
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: UpdateUserInput) =>
      apiFetch<AdminUser>(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }),
  });
}

export interface AuditLogsFilters {
  page: number;
  action?: string;
  from?: string; // instant ISO 8601 inclus
  to?: string; // instant ISO 8601 inclus
}

function auditLogsParams(filters: Omit<AuditLogsFilters, 'page'>): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.action) params.set('action', filters.action);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  return params;
}

export function useAuditLogs(filters: AuditLogsFilters) {
  const params = auditLogsParams(filters);
  params.set('page', String(filters.page));

  return useQuery({
    queryKey: ['admin', 'audit-logs', filters],
    queryFn: () => apiFetch<AuditLogsResponse>(`/api/admin/audit-logs?${params.toString()}`),
    // Garde le tableau affiché pendant le rechargement : les filtres restent
    // à l'écran (et gardent le focus) quand on les modifie.
    placeholderData: keepPreviousData,
  });
}

export type AuditExportFormat = 'csv' | 'json';

// Télécharge toutes les entrées correspondant aux filtres (pas seulement la
// page affichée).
export function exportAuditLogs(filters: Omit<AuditLogsFilters, 'page'>, format: AuditExportFormat): Promise<Blob> {
  const params = auditLogsParams(filters);
  params.set('format', format);
  return apiFetchBlob(`/api/admin/audit-logs/export?${params.toString()}`);
}
