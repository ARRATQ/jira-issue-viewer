import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/apiClient';
import type { AttachmentExport } from '../types/attachmentExport';

// 'admin' : Admin › Requêtes, exports complets partagés entre admins.
// 'me' : vue d'une requête (tous rôles), exports propres à l'utilisateur et
// limités aux pièces jointes qu'il a le droit de voir.
export type AttachmentExportScope = 'admin' | 'me';

const BASE_PATH: Record<AttachmentExportScope, string> = { admin: '/api/admin', me: '/api/me' };

function exportsKey(scope: AttachmentExportScope) {
  return [scope, 'attachment-exports'] as const;
}

// Rafraîchissement de la progression tant qu'un export tourne.
const POLL_INTERVAL_MS = 2_000;

function isActive(job: AttachmentExport): boolean {
  return job.status === 'preparing' || job.status === 'running';
}

export function useAttachmentExports(scope: AttachmentExportScope = 'admin') {
  return useQuery({
    queryKey: exportsKey(scope),
    queryFn: () => apiFetch<{ exports: AttachmentExport[] }>(`${BASE_PATH[scope]}/attachments-exports`),
    refetchInterval: (query) => (query.state.data?.exports?.some(isActive) ? POLL_INTERVAL_MS : false),
  });
}

export function useStartAttachmentExport(scope: AttachmentExportScope = 'admin') {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (queryId: string) =>
      apiFetch<AttachmentExport>(`${BASE_PATH[scope]}/queries/${encodeURIComponent(queryId)}/attachments-export`, {
        method: 'POST',
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: exportsKey(scope) }),
  });
}

// Annule un export en cours ou supprime un export terminé.
export function useDeleteAttachmentExport(scope: AttachmentExportScope = 'admin') {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (exportId: string) =>
      apiFetch<void>(`${BASE_PATH[scope]}/attachments-exports/${encodeURIComponent(exportId)}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: exportsKey(scope) }),
  });
}
