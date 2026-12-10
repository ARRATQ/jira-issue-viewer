import { QueryClient } from '@tanstack/react-query';
import { getAuth, subscribe } from './authStore';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

// Les réponses de l'API dépendent de l'utilisateur connecté (rôle, suivi des
// dossiers : badges « Nouveau / Mis à jour »…). Au changement de compte dans
// le même navigateur, le cache de l'ancien compte est vidé pour ne jamais lui
// être resservi.
export function clearCacheOnUserChange(client: QueryClient): () => void {
  let currentUserId = getAuth()?.user.id ?? null;
  return subscribe((auth) => {
    const nextUserId = auth?.user.id ?? null;
    if (nextUserId === currentUserId) return;
    currentUserId = nextUserId;
    client.clear();
  });
}

clearCacheOnUserChange(queryClient);
