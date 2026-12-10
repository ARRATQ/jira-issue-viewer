import { describe, it, expect, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { setAuth } from '../src/lib/authStore';
import { clearCacheOnUserChange } from '../src/lib/queryClient';

function auth(id: string) {
  return { accessToken: 'a', refreshToken: 'r', user: { id, email: `${id}@example.com`, name: id, role: 'USER' as const } };
}

describe('clearCacheOnUserChange', () => {
  beforeEach(() => setAuth(auth('alice')));

  it("drops the previous account's cached data when another user logs in", () => {
    const client = new QueryClient();
    const stop = clearCacheOnUserChange(client);
    client.setQueryData(['query-issues', 'q1'], { issues: ['alice-view'] });

    // Rafraîchir le jeton du même compte ne vide rien.
    setAuth({ ...auth('alice'), accessToken: 'b' });
    expect(client.getQueryData(['query-issues', 'q1'])).toBeDefined();

    setAuth(null);
    setAuth(auth('bob'));
    expect(client.getQueryData(['query-issues', 'q1'])).toBeUndefined();
    stop();
  });
});
