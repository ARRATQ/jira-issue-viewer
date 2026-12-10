import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/apiClient';
import type { IssueSummary, IssueTracking, QueryIssuesResponse, WorkStatus, WorkStatusInfo } from '../types/issue';

const EMPTY_TRACKING: IssueTracking = { freshness: null, lastSeenAt: null, workStatus: null };

// Met à jour le suivi des dossiers dans toutes les listes en cache (un même
// dossier peut figurer dans plusieurs requêtes), sans recharger depuis Jira.
export function patchCachedTracking(
  queryClient: QueryClient,
  keys: readonly string[],
  patch: (tracking: IssueTracking) => IssueTracking,
): void {
  const wanted = new Set(keys);
  queryClient.setQueriesData<QueryIssuesResponse>({ queryKey: ['query-issues'] }, (data) => {
    if (!data || !data.issues.some((issue) => wanted.has(issue.key))) return data;
    return {
      ...data,
      issues: data.issues.map(
        (issue): IssueSummary =>
          wanted.has(issue.key) ? { ...issue, tracking: patch(issue.tracking ?? EMPTY_TRACKING) } : issue,
      ),
    };
  });
}

export function markCachedSeen(queryClient: QueryClient, keys: readonly string[]): void {
  const now = new Date().toISOString();
  patchCachedTracking(queryClient, keys, (tracking) => ({ ...tracking, freshness: null, lastSeenAt: now }));
}

// « Marquer comme lu » pour une sélection de dossiers.
export function useMarkSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keys: string[]) =>
      apiFetch<void>('/api/issues/seen', { method: 'POST', body: JSON.stringify({ keys }) }),
    onSuccess: (_data, keys) => markCachedSeen(queryClient, keys),
  });
}

export function useSetWorkStatus(issueKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: WorkStatus | null) =>
      apiFetch<{ workStatus: WorkStatusInfo | null }>(`/api/issues/${encodeURIComponent(issueKey)}/work-status`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      }),
    onSuccess: ({ workStatus }) =>
      patchCachedTracking(queryClient, [issueKey], (tracking) => ({ ...tracking, workStatus })),
  });
}
