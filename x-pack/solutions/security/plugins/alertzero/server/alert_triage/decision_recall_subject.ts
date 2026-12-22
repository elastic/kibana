/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import { MAX_PROPOSAL_DECISION_SUBJECT_CHARS } from '../../common/step_types/proposal_decision_memory';

const QUERY_PREFIX =
  'Refused proposals to close alerts as false positives involving these entities:';
const MAX_ENTITY_NAME_CHARS = 128;
const OMITTED_COUNT_LABEL = 'Additional entity names omitted: ';
const ENTITY_LINES_BUDGET =
  MAX_PROPOSAL_DECISION_SUBJECT_CHARS -
  QUERY_PREFIX.length -
  OMITTED_COUNT_LABEL.length -
  String(Number.MAX_SAFE_INTEGER).length -
  2;

export const CLOSURE_ENTITY_NAME_FIELDS = ['user.name', 'host.name'] as const;

const entityNames = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value])
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.trim())
    .filter(Boolean);

/** Formats distinct user and host names by frequency without truncating individual names. */
export const formatClosureRecallEntities = (alerts: readonly Record<string, unknown>[]): string => {
  const frequencies = new Map<string, number>();
  const omitted = new Set<string>();
  for (const alert of alerts) {
    for (const field of CLOSURE_ENTITY_NAME_FIELDS) {
      for (const name of new Set(entityNames(get(alert, field)))) {
        const quoted = name.length <= MAX_ENTITY_NAME_CHARS ? JSON.stringify(name) : undefined;
        if (!quoted || quoted.length > MAX_ENTITY_NAME_CHARS + 2) {
          omitted.add(`${field}: ${name}`);
          continue;
        }
        const entry = `${field}: ${quoted}`;
        frequencies.set(entry, (frequencies.get(entry) ?? 0) + 1);
      }
    }
  }

  const lines: string[] = [];
  let length = 0;
  let omittedCount = omitted.size;
  for (const [entry] of [...frequencies].sort(
    ([, leftCount], [, rightCount]) => rightCount - leftCount
  )) {
    if (length + entry.length + 1 > ENTITY_LINES_BUDGET) {
      omittedCount++;
      continue;
    }
    length += entry.length + 1;
    lines.push(entry);
  }
  if (lines.length > 0 && omittedCount > 0) {
    lines.push(OMITTED_COUNT_LABEL + omittedCount);
  }
  return lines.join('\n');
};

/** Builds the recall query for a batch from its distinct user and host names. */
export const buildClosureRefusalRecallQuery = (
  alerts: readonly Record<string, unknown>[]
): string => {
  const entities = formatClosureRecallEntities(alerts);
  return entities ? `${QUERY_PREFIX}\n${entities}` : '';
};
