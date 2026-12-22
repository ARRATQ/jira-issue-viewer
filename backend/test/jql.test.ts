import { describe, expect, it } from 'vitest';
import { restrictJqlToIssue, stripOrderBy } from '../src/lib/jql';

describe('stripOrderBy', () => {
  it.each([
    ['project = A ORDER BY created DESC', 'project = A'],
    ['project = A order  by created', 'project = A'],
    ['ORDER BY created', ''],
    ['project = A', 'project = A'],
    ['summary ~ "order by" AND project = A ORDER BY key', 'summary ~ "order by" AND project = A'],
    ["summary ~ 'l\\'order by' ORDER BY key", "summary ~ 'l\\'order by'"],
    ['"Border by" = 1 AND reorder = 2', '"Border by" = 1 AND reorder = 2'],
  ])('%s', (jql, expected) => {
    expect(stripOrderBy(jql)).toBe(expected);
  });
});

describe('restrictJqlToIssue', () => {
  it('keeps the precedence of OR', () => {
    expect(restrictJqlToIssue('project = A OR project = B ORDER BY key', 'A-1')).toBe(
      'issuekey = "A-1" AND (project = A OR project = B)',
    );
  });

  it('accepts a JQL made only of a sort', () => {
    expect(restrictJqlToIssue('ORDER BY created', 'A-1')).toBe('issuekey = "A-1"');
  });
});
