const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/i;
const MAX_LENGTH = 100;

export function isIssueKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_LENGTH && ISSUE_KEY.test(value);
}
