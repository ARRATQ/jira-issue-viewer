import { describe, expect, it, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { Readable } from 'node:stream';
import { createFakePrisma } from './helpers/fakePrisma';
import { readZip } from './helpers/readZip';

const fakePrisma = createFakePrisma();
vi.mock('../src/lib/prisma', () => ({ prisma: fakePrisma }));

const fakeJiraClient = {
  searchIssues: vi.fn(),
  issueMatchesJql: vi.fn(),
  getIssue: vi.fn(),
  getFieldsMeta: vi.fn(),
  getAttachmentsWithReporter: vi.fn(),
  getAttachmentStream: vi.fn(),
};

vi.mock('../src/lib/jira', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/jira')>();
  return {
    ...actual,
    JiraClient: vi.fn().mockImplementation(() => fakeJiraClient),
  };
});

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
  process.env.JIRA_URL = 'https://jira.example.com';
  process.env.JIRA_PAT = 'test-pat';
});

beforeEach(() => {
  fakePrisma.reset();
  vi.clearAllMocks();
  fakeJiraClient.issueMatchesJql.mockResolvedValue(true);
  // Le cache des recherches est un état de module : un résultat mis en cache
  // par un test fausserait le suivant.
  clearIssueSearchCache();
});

const { createApp } = await import('../src/app');
const { signAccessToken } = await import('../src/lib/tokens');
const { createQuery } = await import('../src/services/savedQueries');
const { clearIssueSearchCache } = await import('../src/services/issueSearch');

function tokenFor(role: 'ADMIN' | 'USER', sub = 'user-1') {
  return signAccessToken({ sub, email: `${sub}@example.com`, role });
}

describe('GET /api/queries', () => {
  it('returns 401 without a token', async () => {
    const res = await request(createApp()).get('/api/queries');
    expect(res.status).toBe(401);
  });

  it('lists saved queries ordered by position, accessible to USER', async () => {
    await createQuery({ name: 'Second', jql: 'project = B', position: 1 });
    await createQuery({ name: 'First', jql: 'project = A', position: 0 });

    const res = await request(createApp())
      .get('/api/queries')
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.status).toBe(200);
    expect(res.body.queries.map((q: { name: string }) => q.name)).toEqual(['First', 'Second']);
  });
});

describe('GET /api/queries/:queryId/issues', () => {
  it('returns 404 for an unknown queryId', async () => {
    const res = await request(createApp())
      .get('/api/queries/does-not-exist/issues')
      .set('Authorization', `Bearer ${tokenFor('USER')}`);
    expect(res.status).toBe(404);
  });

  it("returns 400 when the query's JQL is empty", async () => {
    const query = await createQuery({ name: 'Empty', jql: '' });
    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);
    expect(res.status).toBe(400);
  });

  it('returns the issue list (with configured list columns resolved) and logs VIEW_LIST', async () => {
    const query = await createQuery({
      name: 'Export',
      jql: 'project = PROJ',
      listColumns: [{ fieldName: 'Profil Export' }, { fieldName: 'Offre Export' }],
      tabs: [{ id: 'infos', label: 'Infos', position: 0, visibleToUser: true, fields: [{ fieldName: 'Raison Sociale' }] }],
      autresVisibleToUser: false,
    });
    fakeJiraClient.searchIssues.mockResolvedValue({
      issues: [
        {
          key: 'PROJ-1',
          summary: 'Ticket un',
          status: 'Open',
          issueType: 'Task',
          extraFields: { 'Profil Export': 'Débutant', 'Offre Export': 'Premium' },
          attachmentCounts: { all: 3, fromReporter: 1 },
        },
      ],
      total: 1,
    });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.status).toBe(200);
    expect(res.body.queryId).toBe(query.id);
    expect(res.body.jql).toBe('project = PROJ');
    expect(res.body.autresVisibleToUser).toBe(false);
    expect(res.body.total).toBe(1);
    expect(res.body.truncated).toBe(false);
    expect(res.body.tabs).toEqual([
      { id: 'infos', label: 'Infos', position: 0, visibleToUser: true, fields: [{ fieldName: 'Raison Sociale' }] },
    ]);
    expect(res.body.issues).toEqual([
      {
        key: 'PROJ-1',
        summary: 'Ticket un',
        status: 'Open',
        issueType: 'Task',
        // USER : seules les pièces jointes du rapporteur sont comptées.
        extraFields: { 'Profil Export': 'Débutant', 'Offre Export': 'Premium', 'Nombre de pièces jointes': '1' },
        tracking: { freshness: null, lastSeenAt: null, workStatus: null },
      },
    ]);
    // Les champs des onglets visibles sont récupérés aussi, pour que
    // l'utilisateur puisse les ajouter comme colonnes sans nouvel appel.
    expect(fakeJiraClient.searchIssues).toHaveBeenCalledWith('project = PROJ', [
      'Profil Export',
      'Offre Export',
      'Raison Sociale',
    ]);
    expect(res.body.listColumns).toEqual([{ fieldName: 'Profil Export' }, { fieldName: 'Offre Export' }]);
    expect(res.body.availableColumns).toEqual([
      { fieldName: 'Profil Export' },
      { fieldName: 'Offre Export' },
      { fieldName: 'Raison Sociale' },
      { fieldName: 'Nombre de pièces jointes' },
    ]);

    const logs = fakePrisma.__state.auditLogs;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      userId: 'user-1',
      action: 'VIEW_LIST',
      entityType: 'saved_query',
      entityKey: query.id,
    });
  });
});

describe('GET /api/queries/:queryId/issues — truncation and cache', () => {
  const ONE_ISSUE = {
    key: 'PROJ-1',
    summary: 'Un',
    status: null,
    issueType: null,
    extraFields: {},
    attachmentCounts: { all: 0, fromReporter: 0 },
  };

  it('flags the list as truncated when Jira reports more issues than were fetched', async () => {
    const query = await createQuery({ name: 'Gros volume', jql: 'project = BIG' });
    fakeJiraClient.searchIssues.mockResolvedValue({ issues: [ONE_ISSUE], total: 4200 });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.body.total).toBe(4200);
    expect(res.body.truncated).toBe(true);
  });

  it('serves a repeated identical search from the cache, but still logs each view', async () => {
    const query = await createQuery({ name: 'Cache', jql: 'project = CACHE' });
    fakeJiraClient.searchIssues.mockResolvedValue({ issues: [ONE_ISSUE], total: 1 });

    for (const sub of ['user-1', 'user-2']) {
      const res = await request(createApp())
        .get(`/api/queries/${query.id}/issues`)
        .set('Authorization', `Bearer ${tokenFor('USER', sub)}`);
      expect(res.body.issues).toHaveLength(1);
    }

    expect(fakeJiraClient.searchIssues).toHaveBeenCalledTimes(1);
    expect(fakePrisma.__state.auditLogs).toHaveLength(2);
  });

  it('does not cache a failed search', async () => {
    const query = await createQuery({ name: 'Erreur', jql: 'project = ERR' });
    fakeJiraClient.searchIssues.mockRejectedValueOnce(new Error('Jira down'));
    fakeJiraClient.searchIssues.mockResolvedValueOnce({ issues: [ONE_ISSUE], total: 1 });

    const first = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);
    const second = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(first.status).toBeGreaterThanOrEqual(500);
    expect(second.status).toBe(200);
    expect(fakeJiraClient.searchIssues).toHaveBeenCalledTimes(2);
  });
});

describe('GET /api/queries/:queryId/issues — available columns by role', () => {
  async function createQueryWithHiddenTab() {
    return createQuery({
      name: 'Export',
      jql: 'project = PROJ',
      listColumns: [{ fieldName: 'Profil Export' }],
      tabs: [
        { id: 'interne', label: 'Interne', position: 1, visibleToUser: false, fields: [{ fieldName: 'Marge' }] },
        {
          id: 'infos',
          label: 'Infos',
          position: 0,
          visibleToUser: true,
          fields: [{ fieldName: 'Raison Sociale' }, { fieldName: 'profil export ' }],
        },
      ],
    });
  }

  it('excludes fields of tabs hidden from USER and dedupes by normalized name', async () => {
    const query = await createQueryWithHiddenTab();
    fakeJiraClient.searchIssues.mockResolvedValue({ issues: [], total: 0 });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.status).toBe(200);
    expect(res.body.availableColumns).toEqual([
      { fieldName: 'Profil Export' },
      { fieldName: 'Raison Sociale' },
      { fieldName: 'Nombre de pièces jointes' },
    ]);
    expect(fakeJiraClient.searchIssues).toHaveBeenCalledWith('project = PROJ', ['Profil Export', 'Raison Sociale']);
  });

  it('includes fields of every tab for ADMIN, ordered by tab position', async () => {
    const query = await createQueryWithHiddenTab();
    fakeJiraClient.searchIssues.mockResolvedValue({ issues: [], total: 0 });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);

    expect(res.body.availableColumns).toEqual([
      { fieldName: 'Profil Export' },
      { fieldName: 'Raison Sociale' },
      { fieldName: 'Marge' },
      { fieldName: 'Nombre de pièces jointes' },
    ]);
  });

  it('counts every attachment for ADMIN', async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    fakeJiraClient.searchIssues.mockResolvedValue({
      issues: [
        {
          key: 'PROJ-1',
          summary: 'Un',
          status: null,
          issueType: null,
          extraFields: {},
          attachmentCounts: { all: 3, fromReporter: 1 },
        },
      ],
      total: 1,
    });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);

    expect(res.body.issues[0].extraFields).toEqual({ 'Nombre de pièces jointes': '3' });
    expect(res.body.issues[0]).not.toHaveProperty('attachmentCounts');
  });
});

describe('GET /api/queries/:queryId/issues/:key', () => {
  it('returns 404 for an unknown queryId', async () => {
    const res = await request(createApp())
      .get('/api/queries/does-not-exist/issues/PROJ-1')
      .set('Authorization', `Bearer ${tokenFor('USER')}`);
    expect(res.status).toBe(404);
  });

  it('returns the issue detail and logs VIEW_ISSUE with the queryId in details', async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    fakeJiraClient.getFieldsMeta.mockResolvedValue(new Map());
    fakeJiraClient.getIssue.mockResolvedValue({
      key: 'PROJ-1',
      summary: 'Ticket un',
      status: 'Open',
      issueType: 'Task',
      fields: [],
      attachments: [],
      reporterId: null,
      reporterName: null,
    });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/PROJ-1`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.status).toBe(200);
    expect(res.body.key).toBe('PROJ-1');

    const logs = fakePrisma.__state.auditLogs;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'VIEW_ISSUE', entityKey: 'PROJ-1', details: { queryId: query.id } });
  });
});

describe('GET /api/queries/:queryId/issues/:key/attachments/:id', () => {
  const REPORTER_DOC = {
    id: '1001',
    filename: 'doc.pdf',
    mimeType: 'application/pdf',
    size: 3,
    contentUrl: 'https://jira.example.com/x',
    authorId: 'reporter',
    authorName: null,
  };
  const INTERNAL_NOTE = { ...REPORTER_DOC, id: '1002', filename: 'note-interne.docx', authorId: 'agent42' };

  function stubJira() {
    fakeJiraClient.getAttachmentsWithReporter.mockResolvedValue({
      attachments: [REPORTER_DOC, INTERNAL_NOTE],
      reporterId: 'reporter',
    });
    fakeJiraClient.getAttachmentStream.mockResolvedValue({
      body: Readable.toWeb(Readable.from([Buffer.from('abc')])),
      contentType: 'application/pdf',
      contentLength: 3,
    });
  }

  it("streams a reporter's attachment to USER and logs DOWNLOAD_ATTACHMENT", async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    stubJira();

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/PROJ-1/attachments/1001`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(res.body as Buffer).toString('utf8')).toBe('abc');

    const logs = fakePrisma.__state.auditLogs;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'DOWNLOAD_ATTACHMENT', entityKey: '1001', details: { queryId: query.id } });
  });

  it('refuses (404) to USER an attachment not uploaded by the reporter, without fetching or logging it', async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    stubJira();

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/PROJ-1/attachments/1002`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.status).toBe(404);
    expect(fakeJiraClient.getAttachmentStream).not.toHaveBeenCalled();
    expect(fakePrisma.__state.auditLogs).toHaveLength(0);
  });

  it('lets ADMIN download any attachment of the issue', async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    stubJira();

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/PROJ-1/attachments/1002`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);

    expect(res.status).toBe(200);
    expect(fakeJiraClient.getAttachmentStream).toHaveBeenCalledWith(INTERNAL_NOTE.contentUrl);
  });

  it('returns 404 when the attachment id does not exist on the issue', async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    fakeJiraClient.getAttachmentsWithReporter.mockResolvedValue({ attachments: [], reporterId: 'reporter' });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/PROJ-1/attachments/unknown`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);

    expect(res.status).toBe(404);
  });

  it('returns 404 for an unknown queryId before even reaching Jira', async () => {
    const res = await request(createApp())
      .get('/api/queries/does-not-exist/issues/PROJ-1/attachments/1001')
      .set('Authorization', `Bearer ${tokenFor('USER')}`);
    expect(res.status).toBe(404);
    expect(fakeJiraClient.getAttachmentsWithReporter).not.toHaveBeenCalled();
  });
});

describe('GET /api/queries/:queryId/issues/:key/attachments.zip', () => {
  const ZIP_ATTACHMENTS = [
    { id: '1', filename: 'devis.pdf', mimeType: 'application/pdf', size: 3, contentUrl: 'https://jira.example.com/1', authorId: 'reporter', authorName: null },
    { id: '2', filename: 'photo.jpg', mimeType: 'image/jpeg', size: 3, contentUrl: 'https://jira.example.com/2', authorId: 'agent', authorName: null },
  ];

  function stubStreams() {
    fakeJiraClient.getAttachmentStream.mockImplementation(async (url: string) => ({
      body: Readable.toWeb(Readable.from([Buffer.from(`data:${url}`)])),
      contentType: 'application/octet-stream',
      contentLength: null,
    }));
  }

  async function getZip(path: string, role: 'ADMIN' | 'USER') {
    return request(createApp())
      .get(path)
      .set('Authorization', `Bearer ${tokenFor(role)}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
  }

  it('streams a zip of every attachment for ADMIN and logs DOWNLOAD_ATTACHMENTS_ZIP', async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    fakeJiraClient.getAttachmentsWithReporter.mockResolvedValue({ attachments: ZIP_ATTACHMENTS, reporterId: 'reporter' });
    stubStreams();

    const res = await getZip(`/api/queries/${query.id}/issues/PROJ-1/attachments.zip`, 'ADMIN');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe('attachment; filename="PROJ-1-pieces-jointes.zip"');
    expect(readZip(res.body as Buffer)).toEqual({
      'devis.pdf': 'data:https://jira.example.com/1',
      'photo.jpg': 'data:https://jira.example.com/2',
    });
    expect(fakePrisma.__state.auditLogs[0]).toMatchObject({
      action: 'DOWNLOAD_ATTACHMENTS_ZIP',
      entityKey: 'PROJ-1',
      details: { queryId: query.id, count: 2, filenames: ['devis.pdf', 'photo.jpg'] },
    });
  });

  it("only includes the reporter's attachments for USER", async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    fakeJiraClient.getAttachmentsWithReporter.mockResolvedValue({ attachments: ZIP_ATTACHMENTS, reporterId: 'reporter' });
    stubStreams();

    const res = await getZip(`/api/queries/${query.id}/issues/PROJ-1/attachments.zip`, 'USER');

    expect(res.status).toBe(200);
    expect(Object.keys(readZip(res.body as Buffer))).toEqual(['devis.pdf']);
    expect(fakeJiraClient.getAttachmentStream).toHaveBeenCalledTimes(1);
  });

  it('returns 404 when no attachment is visible, without logging a download', async () => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    fakeJiraClient.getAttachmentsWithReporter.mockResolvedValue({ attachments: ZIP_ATTACHMENTS, reporterId: null });

    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/PROJ-1/attachments.zip`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);

    expect(res.status).toBe(404);
    expect(fakePrisma.__state.auditLogs).toHaveLength(0);
  });

  it('returns 404 for an unknown queryId before reaching Jira', async () => {
    const res = await request(createApp())
      .get('/api/queries/does-not-exist/issues/PROJ-1/attachments.zip')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(404);
    expect(fakeJiraClient.getAttachmentsWithReporter).not.toHaveBeenCalled();
  });

  it('returns 401 without a token', async () => {
    const res = await request(createApp()).get('/api/queries/q/issues/PROJ-1/attachments.zip');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/queries/:queryId/issues/:key — content by role', () => {
  const field = (name: string) => ({ id: name, name, value: `valeur ${name}` });
  const attachment = (id: string, authorId: string) => ({
    id,
    filename: `${id}.pdf`,
    mimeType: 'application/pdf',
    size: 1,
    contentUrl: `https://jira.example.com/${id}`,
    authorId,
    authorName: null,
  });

  async function getDetail(role: 'ADMIN' | 'USER', autresVisibleToUser = false) {
    const query = await createQuery({
      name: 'Export',
      jql: 'project = PROJ',
      tabs: [
        { id: 'infos', label: 'Infos', position: 0, visibleToUser: true, fields: [{ fieldName: 'raison  sociale' }] },
        { id: 'interne', label: 'Interne', position: 1, visibleToUser: false, fields: [{ fieldName: 'Marge' }] },
      ],
      autresVisibleToUser,
    });
    fakeJiraClient.getFieldsMeta.mockResolvedValue(new Map());
    fakeJiraClient.getIssue.mockResolvedValue({
      key: 'PROJ-1',
      summary: 'Un',
      status: 'Open',
      issueType: 'Task',
      fields: [field('Raison Sociale :'), field('Marge'), field('Description')],
      attachments: [attachment('a', 'reporter'), attachment('b', 'agent')],
      reporterId: 'reporter',
      reporterName: null,
    });
    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/PROJ-1`)
      .set('Authorization', `Bearer ${tokenFor(role)}`);
    expect(res.status).toBe(200);
    return {
      names: res.body.fields.map((f: { name: string }) => f.name),
      attachments: res.body.attachments as Array<Record<string, unknown>>,
    };
  }

  it('sends USER only the fields of visible tabs and the attachments of the reporter', async () => {
    const { names, attachments } = await getDetail('USER');
    expect(names).toEqual(['Raison Sociale :']);
    expect(attachments.map((a) => a.id)).toEqual(['a']);
    expect(attachments[0]).not.toHaveProperty('contentUrl');
  });

  it('adds unmapped fields when "Autres" is open to USER, never those of a hidden tab', async () => {
    const { names } = await getDetail('USER', true);
    expect(names).toEqual(['Raison Sociale :', 'Description']);
  });

  it('sends everything to ADMIN, except the Jira URL of attachments', async () => {
    const { names, attachments } = await getDetail('ADMIN');
    expect(names).toEqual(['Raison Sociale :', 'Marge', 'Description']);
    expect(attachments.map((a) => a.id)).toEqual(['a', 'b']);
    expect(attachments.some((a) => 'contentUrl' in a)).toBe(false);
  });
});

describe('issue routes — the issue must belong to the query', () => {
  const SUFFIXES = ['', '/attachments.zip', '/attachments/1'];

  function expectNoIssueRead() {
    expect(fakeJiraClient.getIssue).not.toHaveBeenCalled();
    expect(fakeJiraClient.getAttachmentsWithReporter).not.toHaveBeenCalled();
    expect(fakePrisma.__state.auditLogs).toHaveLength(0);
  }

  it.each(SUFFIXES)('returns 404 for an issue outside the query (%s)', async (suffix) => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    fakeJiraClient.issueMatchesJql.mockResolvedValue(false);
    for (const role of ['USER', 'ADMIN'] as const) {
      const res = await request(createApp())
        .get(`/api/queries/${query.id}/issues/OTHER-9${suffix}`)
        .set('Authorization', `Bearer ${tokenFor(role)}`);
      expect(res.status).toBe(404);
    }
    expect(fakeJiraClient.issueMatchesJql).toHaveBeenCalledWith('OTHER-9', 'project = PROJ');
    expectNoIssueRead();
  });

  it.each(SUFFIXES)('returns 404 for a malformed key, without calling Jira (%s)', async (suffix) => {
    const query = await createQuery({ name: 'Export', jql: 'project = PROJ' });
    const res = await request(createApp())
      .get(`/api/queries/${query.id}/issues/${encodeURIComponent('PROJ-1/x')}${suffix}`)
      .set('Authorization', `Bearer ${tokenFor('USER')}`);
    expect(res.status).toBe(404);
    expect(fakeJiraClient.issueMatchesJql).not.toHaveBeenCalled();
    expectNoIssueRead();
  });
});
