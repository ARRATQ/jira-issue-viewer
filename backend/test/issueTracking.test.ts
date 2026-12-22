import { describe, expect, it, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createFakePrisma } from './helpers/fakePrisma';

const fakePrisma = createFakePrisma();
vi.mock('../src/lib/prisma', () => ({ prisma: fakePrisma }));

const fakeJiraClient = {
  searchIssues: vi.fn(),
  getIssue: vi.fn(),
  issueMatchesJql: vi.fn(),
  getFieldsMeta: vi.fn(),
};

vi.mock('../src/lib/jira', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/jira')>();
  return { ...actual, JiraClient: vi.fn().mockImplementation(() => fakeJiraClient) };
});

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
  process.env.JIRA_URL = 'https://jira.example.com';
  process.env.JIRA_PAT = 'test-pat';
});

const { createApp } = await import('../src/app');
const { signAccessToken } = await import('../src/lib/tokens');
const { createQuery } = await import('../src/services/savedQueries');
const { clearIssueSearchCache } = await import('../src/services/issueSearch');
const { computeFreshness } = await import('../src/services/issueTracking');

beforeEach(() => {
  fakePrisma.reset();
  vi.clearAllMocks();
  clearIssueSearchCache();
});

async function createUser(name: string) {
  return (await fakePrisma.user.create({
    data: { email: `${name}@example.com`, passwordHash: 'x', name },
  })) as { id: string };
}

function auth(userId: string) {
  return `Bearer ${signAccessToken({ sub: userId, email: `${userId}@example.com`, role: 'USER' })}`;
}

const T0 = new Date('2026-12-01T00:00:00Z');

describe('computeFreshness', () => {
  const base = { created: '2026-11-01T00:00:00Z', updated: '2026-11-01T00:00:00Z', lastSeenAt: null, trackingSince: T0, colleagueStatusChangeAt: null };

  it('ignores dossiers older than the start of tracking and unchanged since', () => {
    expect(computeFreshness(base)).toBeNull();
  });

  it('flags a dossier created after the start of tracking as new', () => {
    expect(computeFreshness({ ...base, created: '2026-12-02T00:00:00Z', updated: '2026-12-02T00:00:00Z' })).toBe('new');
  });

  it('flags an older dossier changed after the start of tracking, never opened, as updated', () => {
    expect(computeFreshness({ ...base, updated: '2026-12-02T00:00:00Z' })).toBe('updated');
  });

  it('compares with the last visit once the dossier has been opened', () => {
    const seen = new Date('2026-12-05T00:00:00Z');
    expect(computeFreshness({ ...base, updated: '2026-12-04T00:00:00Z', lastSeenAt: seen })).toBeNull();
    expect(computeFreshness({ ...base, updated: '2026-12-06T00:00:00Z', lastSeenAt: seen })).toBe('updated');
  });

  it("counts a colleague's status change as an update", () => {
    const seen = new Date('2026-12-05T00:00:00Z');
    expect(
      computeFreshness({ ...base, lastSeenAt: seen, colleagueStatusChangeAt: new Date('2026-12-06T00:00:00Z') }),
    ).toBe('updated');
  });
});

describe('suivi des dossiers via les routes', () => {
  async function setup() {
    const alice = await createUser('Alice');
    const bob = await createUser('Bob');
    // Suivi commencé avant les modifications Jira ci-dessous.
    await fakePrisma.user.update({ where: { id: alice.id }, data: { trackingSince: T0 } });
    await fakePrisma.user.update({ where: { id: bob.id }, data: { trackingSince: T0 } });
    const query = await createQuery({ name: 'Q', jql: 'project = PROJ' });
    const recent = new Date(Date.now() - 1000).toISOString();
    fakeJiraClient.searchIssues.mockResolvedValue({
      issues: [
        { key: 'PROJ-1', summary: 'Nouveau', status: 'Open', statusCategory: 'new', issueType: 'Task', created: recent, updated: recent, extraFields: {}, attachmentCounts: { all: 0, fromReporter: 0 } },
        { key: 'PROJ-2', summary: 'Ancien', status: 'Open', statusCategory: 'new', issueType: 'Task', created: '2026-01-01T00:00:00Z', updated: '2026-01-01T00:00:00Z', extraFields: {}, attachmentCounts: { all: 0, fromReporter: 0 } },
      ],
      total: 2,
    });
    return { alice, bob, query };
  }

  async function trackingOf(userId: string, queryId: string) {
    clearIssueSearchCache();
    const res = await request(createApp()).get(`/api/queries/${queryId}/issues`).set('Authorization', auth(userId));
    expect(res.status).toBe(200);
    return Object.fromEntries(res.body.issues.map((i: { key: string; tracking: unknown }) => [i.key, i.tracking]));
  }

  it('starts tracking at the first list load, so existing dossiers are not all new', async () => {
    const carol = await createUser('Carol');
    const { query } = await setup();
    const tracking = await trackingOf(carol.id, query.id);
    expect(tracking['PROJ-1'].freshness).toBeNull();
    expect(tracking['PROJ-2'].freshness).toBeNull();
    expect(fakePrisma.__state.users.get(carol.id)!.trackingSince).toBeInstanceOf(Date);
  });

  it('marks a dossier as seen when its detail is opened', async () => {
    const { alice, query } = await setup();
    expect((await trackingOf(alice.id, query.id))['PROJ-1'].freshness).toBe('new');

    fakeJiraClient.getFieldsMeta.mockResolvedValue(new Map());
    fakeJiraClient.issueMatchesJql.mockResolvedValue(true);
    fakeJiraClient.getIssue.mockResolvedValue({ key: 'PROJ-1', summary: 'Nouveau', status: 'Open', issueType: 'Task', fields: [], attachments: [], reporterId: null, reporterName: null });
    const res = await request(createApp()).get(`/api/queries/${query.id}/issues/PROJ-1`).set('Authorization', auth(alice.id));
    expect(res.status).toBe(200);

    const tracking = await trackingOf(alice.id, query.id);
    expect(tracking['PROJ-1'].freshness).toBeNull();
    expect(tracking['PROJ-1'].lastSeenAt).not.toBeNull();
  });

  it('marks several dossiers as read in one call, for the caller only', async () => {
    const { alice, bob, query } = await setup();
    const res = await request(createApp()).post('/api/issues/seen').set('Authorization', auth(alice.id)).send({ keys: ['PROJ-1', 'PROJ-2'] });
    expect(res.status).toBe(204);
    // Rejouer l'appel ne viole pas la clé unique (userId, issueKey).
    await request(createApp()).post('/api/issues/seen').set('Authorization', auth(alice.id)).send({ keys: ['PROJ-1'] }).expect(204);

    expect((await trackingOf(alice.id, query.id))['PROJ-1'].freshness).toBeNull();
    expect((await trackingOf(bob.id, query.id))['PROJ-1'].freshness).toBe('new');
  });

  it('rejects an invalid list of keys', async () => {
    const { alice } = await setup();
    for (const body of [{}, { keys: [] }, { keys: ['pas une clé'] }]) {
      const res = await request(createApp()).post('/api/issues/seen').set('Authorization', auth(alice.id)).send(body);
      expect(res.status).toBe(400);
    }
  });

  it('shares the work status with colleagues, with who took charge, and logs it', async () => {
    const { alice, bob, query } = await setup();
    await request(createApp()).post('/api/issues/seen').set('Authorization', auth(bob.id)).send({ keys: ['PROJ-2'] }).expect(204);
    await request(createApp()).post('/api/issues/seen').set('Authorization', auth(alice.id)).send({ keys: ['PROJ-2'] }).expect(204);
    // Le changement de statut doit être postérieur à la consultation de Bob.
    await new Promise((resolve) => setTimeout(resolve, 5));

    const res = await request(createApp())
      .put('/api/issues/PROJ-2/work-status')
      .set('Authorization', auth(alice.id))
      .send({ status: 'IN_PROGRESS' });
    expect(res.status).toBe(200);
    expect(res.body.workStatus).toMatchObject({ status: 'IN_PROGRESS', userId: alice.id, userName: 'Alice' });

    const forBob = await trackingOf(bob.id, query.id);
    expect(forBob['PROJ-2'].workStatus).toMatchObject({ status: 'IN_PROGRESS', userName: 'Alice' });
    // Changement fait par une collègue : signalé à Bob…
    expect(forBob['PROJ-2'].freshness).toBe('updated');
    // … mais pas à Alice, qui l'a fait elle-même.
    expect((await trackingOf(alice.id, query.id))['PROJ-2'].freshness).toBeNull();

    expect(fakePrisma.__state.auditLogs.some((l) => l.action === 'SET_WORK_STATUS' && l.entityKey === 'PROJ-2')).toBe(true);
  });

  it('lets a colleague take over and clears the status with null', async () => {
    const { alice, bob, query } = await setup();
    await request(createApp()).put('/api/issues/PROJ-1/work-status').set('Authorization', auth(alice.id)).send({ status: 'TODO' }).expect(200);
    const res = await request(createApp()).put('/api/issues/PROJ-1/work-status').set('Authorization', auth(bob.id)).send({ status: 'DONE' });
    expect(res.body.workStatus).toMatchObject({ status: 'DONE', userName: 'Bob' });

    await request(createApp()).put('/api/issues/PROJ-1/work-status').set('Authorization', auth(bob.id)).send({ status: null }).expect(200);
    expect((await trackingOf(alice.id, query.id))['PROJ-1'].workStatus).toBeNull();
  });

  it('rejects an unknown status', async () => {
    const { alice } = await setup();
    const res = await request(createApp()).put('/api/issues/PROJ-1/work-status').set('Authorization', auth(alice.id)).send({ status: 'FINI' });
    expect(res.status).toBe(400);
  });
});
