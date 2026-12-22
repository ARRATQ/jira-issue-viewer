import type { JiraAttachmentMeta, JiraIssueDetail } from '../lib/jira';
import { visibleAttachmentsFor } from './attachmentArchive';
import type { SavedQueryRecord } from './savedQueries';

type Role = 'ADMIN' | 'USER';

export type IssueDetailView = Omit<JiraIssueDetail, 'attachments'> & {
  attachments: Array<Omit<JiraAttachmentMeta, 'contentUrl'>>;
};

// Même normalisation que le regroupement par onglets du frontend
// (frontend/src/lib/issueFieldGroups.ts).
function normalize(name: string): string {
  return name
    .trim()
    .replace(/\s*:\s*$/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function fieldNames(tabs: SavedQueryRecord['tabs']): Set<string> {
  return new Set(tabs.flatMap((tab) => tab.fields.map((f) => normalize(f.fieldName))));
}

// Fiche telle que le rôle a le droit de la recevoir. USER : champs des onglets
// visibles, plus les champs sans onglet si « Autres » lui est ouvert, et
// pièces jointes du rapporteur. L'URL Jira des pièces jointes n'est utile
// qu'au serveur : elle n'est envoyée à personne.
export function issueDetailFor(
  role: Role,
  issue: JiraIssueDetail,
  query: Pick<SavedQueryRecord, 'tabs' | 'autresVisibleToUser'>,
): IssueDetailView {
  const attachments = visibleAttachmentsFor(role, issue.attachments, issue.reporterId).map(
    ({ contentUrl: _contentUrl, ...meta }) => meta,
  );
  if (role === 'ADMIN') return { ...issue, attachments };

  const visible = fieldNames(query.tabs.filter((tab) => tab.visibleToUser));
  const mapped = fieldNames(query.tabs);
  const fields = issue.fields.filter((field) => {
    const name = normalize(field.name);
    return visible.has(name) || (query.autresVisibleToUser && !mapped.has(name));
  });
  return { ...issue, fields, attachments };
}
