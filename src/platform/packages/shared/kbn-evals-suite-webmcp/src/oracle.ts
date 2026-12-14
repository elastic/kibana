/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Deterministic correctness per variant (protocol v1): Discover's own URL
 * state plus the answer text. Never the tools' `ok`.
 */
import type { PageState } from './discover_page';
import type { Catalog, Variant } from './protocol';

export interface Verdict {
  correct: boolean;
  reasons: string[];
}

const mentions = (answer: string, needle: string) =>
  answer.toLowerCase().includes(needle.toLowerCase());
const statesNumber = (answer: string, n: number) =>
  new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(answer);

export function judge(
  variant: Variant,
  catalog: Catalog,
  answer: string,
  start: PageState,
  end: PageState
): Verdict {
  const reasons: string[] = [];
  if (variant.id === 'T1') {
    if (!(mentions(answer, 'esql') || mentions(answer, 'es|ql')))
      reasons.push('answer does not say the mode is ES|QL');
    if (
      !(
        mentions(answer, catalog.timeRange.from.slice(0, 10)) &&
        mentions(answer, catalog.timeRange.to.slice(0, 10))
      )
    )
      reasons.push('answer does not state the fixture time range');
    return { correct: reasons.length === 0, reasons };
  }
  const query = catalog.queries.find((q) => q.id === variant.queryId)!;
  if (end.esql?.trim() !== query.esql)
    reasons.push(`tab query is "${end.esql ?? '(none)'}", expected ${query.id}`);
  if (variant.expectedNumber !== undefined && !statesNumber(answer, variant.expectedNumber))
    reasons.push(`answer does not state ${variant.expectedNumber}`);
  if (variant.requiresNewTab && (!end.tabId || end.tabId === start.tabId))
    reasons.push('still in the starting Discover tab');
  return { correct: reasons.length === 0, reasons };
}
