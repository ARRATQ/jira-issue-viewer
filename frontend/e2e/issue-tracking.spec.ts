import { test, expect } from '@playwright/test';

// Suivi des dossiers : badges « Nouveau / Mis à jour », statut partagé avec
// la personne qui a pris le dossier en charge. Backend simulé (page.route).
const USER = { id: 'u1', email: 'user@example.com', name: 'Jane Doe', role: 'USER' };
const QUERY_ID = 'q1';

const ISSUES = [
  {
    key: 'PROJ-1',
    summary: 'Demande de subvention Acme',
    status: 'Open',
    statusCategory: 'new',
    issueType: 'Task',
    extraFields: {},
    tracking: { freshness: 'new', lastSeenAt: null, workStatus: null },
  },
  {
    key: 'PROJ-2',
    summary: 'Dossier Globex',
    status: 'En cours',
    statusCategory: 'indeterminate',
    issueType: 'Task',
    extraFields: {},
    tracking: {
      freshness: 'updated',
      lastSeenAt: '2026-12-09T08:00:00.000Z',
      workStatus: { status: 'IN_PROGRESS', userId: 'u1', userName: 'Jane Doe', updatedAt: '2026-12-09T08:00:00.000Z' },
    },
  },
  {
    key: 'PROJ-3',
    summary: 'Dossier Initech',
    status: 'Done',
    statusCategory: 'done',
    issueType: 'Task',
    extraFields: {},
    tracking: {
      freshness: null,
      lastSeenAt: '2026-12-09T08:00:00.000Z',
      workStatus: { status: 'DONE', userId: 'u2', userName: 'Karim B.', updatedAt: '2026-12-08T08:00:00.000Z' },
    },
  },
];

test('shows tracking badges, marks a dossier as seen and takes it in charge', async ({ page }) => {
  let workStatusBody: unknown = null;
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({ json: { accessToken: 'a', refreshToken: 'r', user: USER } }),
  );
  await page.route('**/api/branding', (route) =>
    route.fulfill({ json: { appName: 'jira-issue-viewer', logoDataUrl: null, confidentialityNotice: '' } }),
  );
  await page.route('**/api/queries', (route) =>
    route.fulfill({ json: { queries: [{ id: QUERY_ID, name: 'Dossiers', position: 0 }] } }),
  );
  await page.route('**/api/me/attachments-exports', (route) => route.fulfill({ json: { exports: [] } }));
  await page.route(`**/api/queries/${QUERY_ID}/issues`, (route) =>
    route.fulfill({
      json: {
        queryId: QUERY_ID,
        queryName: 'Dossiers',
        jql: 'project = PROJ',
        listColumns: [],
        availableColumns: [],
        tabs: [],
        autresVisibleToUser: false,
        issues: ISSUES,
        total: ISSUES.length,
        truncated: false,
      },
    }),
  );
  await page.route(`**/api/queries/${QUERY_ID}/issues/PROJ-1`, (route) =>
    route.fulfill({
      json: { key: 'PROJ-1', summary: 'Demande de subvention Acme', status: 'Open', issueType: 'Task', fields: [], attachments: [], reporterId: null, reporterName: null },
    }),
  );
  await page.route('**/api/issues/PROJ-1/work-status', async (route) => {
    workStatusBody = route.request().postDataJSON();
    await route.fulfill({
      json: { workStatus: { status: 'IN_PROGRESS', userId: 'u1', userName: 'Jane Doe', updatedAt: '2026-12-10T09:00:00.000Z' } },
    });
  });

  await page.goto('/login');
  await page.getByLabel('Email').fill('user@example.com');
  await page.getByLabel('Mot de passe').fill('secret');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Se connecter' }).click();

  const table = page.getByRole('table');
  await expect(table.getByText('Nouveau')).toBeVisible();
  await expect(table.getByText('Mis à jour')).toBeVisible();
  await expect(table.getByText('Karim B.')).toBeVisible();
  await expect(page.getByRole('button', { name: '2 nouveaux ou mis à jour' })).toBeVisible();
  await page.screenshot({ path: 'test-results/issue-tracking-list.png', fullPage: true });

  await page.getByRole('button', { name: 'PROJ-1' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('heading', { name: 'Demande de subvention Acme' })).toBeVisible();
  // Fiche ouverte : le badge disparaît de la liste.
  await expect(table.getByText('Nouveau')).toHaveCount(0);

  await drawer.getByLabel('Suivi').selectOption('IN_PROGRESS');
  await expect(drawer.getByText('Pris en charge par')).toContainText('vous');
  expect(workStatusBody).toEqual({ status: 'IN_PROGRESS' });
  await page.screenshot({ path: 'test-results/issue-tracking-drawer.png' });
});
