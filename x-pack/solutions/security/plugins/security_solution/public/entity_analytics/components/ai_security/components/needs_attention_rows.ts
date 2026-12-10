/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type AttentionKind = 'alert' | 'finding';

export interface AttentionRow {
  readonly key: string;
  readonly kind: AttentionKind;
  readonly severity?: string;
}

export const ATTENTION_ROWS_SHOWN = 3;

const SEVERITY_RANK: Readonly<Record<string, number>> = { low: 1, medium: 2, high: 3, critical: 4 };
const rank = (severity: string | undefined): number =>
  SEVERITY_RANK[severity?.toLowerCase() ?? ''] ?? 0;

/** By severity, highest first. Among equals a policy finding comes before an alert, and the rest keep their order. */
export const sortAttention = <T extends AttentionRow>(rows: readonly T[]): T[] =>
  rows
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        rank(b.row.severity) - rank(a.row.severity) ||
        Number(b.row.kind === 'finding') - Number(a.row.kind === 'finding') ||
        a.index - b.index
    )
    .map(({ row }) => row);

/**
 * The rows a list shows closed, and the rest. Three rows show. Where each kind exists and one is not among the first
 * three, its highest takes the third place, so a policy finding that still matches is never behind "Show more", and
 * nor is an alert. Opened, the rest follow the third row in their own order.
 */
export const splitAttention = <T extends AttentionRow>(
  rows: readonly T[]
): { readonly shown: T[]; readonly more: T[] } => {
  const sorted = sortAttention(rows);
  if (sorted.length <= ATTENTION_ROWS_SHOWN) return { shown: sorted, more: [] };
  const shown = sorted.slice(0, ATTENTION_ROWS_SHOWN);
  const more = sorted.slice(ATTENTION_ROWS_SHOWN);
  (['finding', 'alert'] as const).forEach((kind) => {
    if (shown.some((row) => row.kind === kind)) return;
    const promoted = more.find((row) => row.kind === kind);
    if (!promoted) return;
    // The lowest row that is not the only one of the other kind steps down.
    const other = kind === 'finding' ? 'alert' : 'finding';
    const stepDown = [...shown].reverse().find((row) => row.kind === other);
    if (!stepDown) return;
    shown.splice(shown.indexOf(stepDown), 1);
    more.splice(more.indexOf(promoted), 1);
    shown.push(promoted);
    more.unshift(stepDown);
  });
  return { shown, more: sortAttention(more) };
};

export const countAttention = (rows: readonly AttentionRow[]) => ({
  alerts: rows.filter(({ kind }) => kind === 'alert').length,
  findings: rows.filter(({ kind }) => kind === 'finding').length,
});
