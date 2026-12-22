// Chaîne entre guillemets (échappements compris) ou clause ORDER BY : les
// chaînes sont consommées d'abord, pour ignorer un « order by » qu'elles
// contiendraient.
const STRING_OR_ORDER_BY = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\border\s+by\b/gi;

export function stripOrderBy(jql: string): string {
  for (const match of jql.matchAll(STRING_OR_ORDER_BY)) {
    if (/^order/i.test(match[0])) return jql.slice(0, match.index).trim();
  }
  return jql.trim();
}

// Restreint un JQL à un seul dossier. `issueKey` doit avoir été validée
// (isIssueKey). Les parenthèses préservent la priorité des OR du JQL.
export function restrictJqlToIssue(jql: string, issueKey: string): string {
  const filter = stripOrderBy(jql);
  const byKey = `issuekey = "${issueKey}"`;
  return filter ? `${byKey} AND (${filter})` : byKey;
}
