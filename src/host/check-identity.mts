interface CheckIdentity {
  suite: string
  criterionId?: string | undefined
}

// Criteria are numbered within the current task revision, just as in coverage.
export function isCriterionId(value: unknown, criteria: readonly string[] | undefined): value is string {
  return typeof value === 'string' && !!criteria?.some((_, index) => value === 'C' + (index + 1))
}

export function checkKey(check: CheckIdentity) {
  return check.suite === 'custom' && check.criterionId ? 'custom:' + check.criterionId : check.suite
}

// Attempts are appended at launch. Completion order and changes to a script
// must not choose the winner. Unlabelled probes retain their own suite key.
export function latestChecks<T extends CheckIdentity>(checks: readonly T[] | undefined) {
  const latest = new Map<string, T>()
  for (const check of checks ?? []) latest.set(checkKey(check), check)
  return latest
}
