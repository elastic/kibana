/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const STATE_COLORS: Record<string, string> = {
  passed: 'success',
  failed: 'danger',
  failing: 'danger',
  partially_failed: 'warning',
  broken: 'danger',
  timed_out: 'danger',
  canceled: 'subdued',
  canceling: 'subdued',
  skipped: 'subdued',
  not_run: 'subdued',
  running: 'primary',
  assigned: 'primary',
  accepted: 'primary',
  // Pending states stay neutral so amber only means "some steps failed".
  scheduled: 'subdued',
  waiting: 'subdued',
  creating: 'subdued',
  blocked: 'subdued',
};

/** States where at least one step failed: the model or suite needs attention. */
export const hasFailures = (state: string): boolean =>
  toStateColor(state) === 'danger' || state === 'partially_failed';

/** EuiHealth color for a Buildkite build or job state. */
export const toStateColor = (state: string): string => STATE_COLORS[state] ?? 'subdued';

/** EuiBadge color for a build or job state. */
export const toStateBadgeColor = (state: string): string => {
  const color = toStateColor(state);
  return color === 'subdued' ? 'default' : color;
};

/** "passed", "not_run" → "Passed", "Not run". */
export const toStateLabel = (state: string): string => {
  const words = state.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Compact elapsed time, e.g. "45s", "12m 5s", "1h 3m"; running steps count up to `now`. */
export const formatDuration = (
  startedAt: string | undefined,
  finishedAt: string | undefined,
  now: number = Date.now()
): string => {
  if (!startedAt) {
    return '-';
  }
  const end = finishedAt ? new Date(finishedAt).getTime() : now;
  const totalSeconds = Math.max(0, Math.round((end - new Date(startedAt).getTime()) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
};
