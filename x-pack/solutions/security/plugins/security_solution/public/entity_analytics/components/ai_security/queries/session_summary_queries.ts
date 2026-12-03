/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getAiAgentSessionIndex } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { SESSION_COLUMNS } from '../sessions/session_records';

/** The most sessions the Sessions tab lists. The newest come first, and the window is 30 days. */
export const SESSION_LIST_MAX_ROWS = 500;

const inWindow = (from: string): string => `event.start >= ${escapeStringValue(from)}`;

/** Every session in the window, newest first. */
export const buildSessionListQuery = (namespace: string, from: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAiAgentSessionIndex(namespace)}`,
    `| WHERE ${inWindow(from)}`,
    '| SORT event.start DESC',
    `| LIMIT ${SESSION_LIST_MAX_ROWS}`,
    `| KEEP ${SESSION_COLUMNS.join(', ')}`,
  ].join('\n');
