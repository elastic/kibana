/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceRound } from '@kbn/evals-plugin/server';
import type { KnowledgeRead } from './knowledge_reads';

const IDENTIFIER_RE = /[a-z0-9]+(?:[._:/-][a-z0-9]+)+|[a-z0-9_]{10,}/g;
const MIN_IDENTIFIER_LENGTH = 6;
const MAX_IDENTIFIERS_PER_ITEM = 400;
const WORKSPACE_PREFIX = 'workspace/';

const collectStrings = (value: unknown, out: string[]): string[] => {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    value.forEach((entry) => collectStrings(entry, out));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((entry) => collectStrings(entry, out));
  }
  return out;
};

const textOf = (value: unknown): string => collectStrings(value, []).join('\n');

/** Names, field names and other identifier-like words in the text, such as `status_code`. */
const identifiersIn = (text: string): Set<string> =>
  new Set(
    (text.toLowerCase().match(IDENTIFIER_RE) ?? []).filter(
      (identifier) =>
        identifier.length >= MIN_IDENTIFIER_LENGTH &&
        /[a-z]/.test(identifier) &&
        !identifier.startsWith(WORKSPACE_PREFIX)
    )
  );

/**
 * The identifiers an opened item introduced that show up again later. An identifier counts as new
 * when it is not in the task, in an earlier result, or in a call made up to and including the one
 * that opened the item. It counts as reused when a later call's arguments or the final answer
 * contain it.
 *
 * Reuse is necessary for an item to have steered the investigation, not sufficient: an item that
 * only said where to look is reused as well. It tells the judge where to look, and an item with no
 * reuse cannot have steered anything.
 */
export const reusedIdentifiers = (round: EvidenceRound, item: KnowledgeRead): string[] => {
  const known = identifiersIn(round.input.message);
  round.steps.forEach((step, index) => {
    if (index <= item.stepIndex) {
      identifiersIn(textOf(step.arguments)).forEach((identifier) => known.add(identifier));
    }
    if (index < item.stepIndex) {
      identifiersIn(textOf(step.result)).forEach((identifier) => known.add(identifier));
    }
  });

  const later = [
    ...round.steps.slice(item.stepIndex + 1).map((step) => textOf(step.arguments)),
    round.response.message,
  ]
    .join('\n')
    .toLowerCase();

  return [...identifiersIn(item.content)]
    .filter((identifier) => !known.has(identifier))
    .slice(0, MAX_IDENTIFIERS_PER_ITEM)
    .filter((identifier) => later.includes(identifier));
};
