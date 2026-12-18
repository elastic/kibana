/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_PROPOSAL_DECISION_SUBJECT_CHARS } from '../../common/step_types/proposal_decision_memory';
import { getField } from './pattern_key';

const QUERY_PREFIX =
  'Refused proposals to close alerts as false positives involving these entities:';
const FIELDS = ['user.name', 'host.name'] as const;

/** Builds one subject query for a batch, using whole user and host names within the recall budget. */
export const buildClosureDecisionSubject = (alerts: readonly Record<string, unknown>[]): string => {
  const entities = new Set<string>();
  let length = QUERY_PREFIX.length;
  for (const alert of alerts) {
    for (const field of FIELDS) {
      const value = getField(alert, field);
      if (
        typeof value !== 'string' ||
        value.trim() === '' ||
        value.length > MAX_PROPOSAL_DECISION_SUBJECT_CHARS
      ) {
        continue;
      }
      const entry = `\n${field}: ${JSON.stringify(value.trim())}`;
      if (!entities.has(entry) && length + entry.length <= MAX_PROPOSAL_DECISION_SUBJECT_CHARS) {
        entities.add(entry);
        length += entry.length;
      }
    }
  }
  return entities.size > 0 ? QUERY_PREFIX + [...entities].join('') : '';
};
