/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import {
  getClaudeCodeOtelIndex,
  getCursorIndex,
  getEndpointProcessIndex,
} from '../../../../../common/entity_analytics/ai_security/activity/constants';

/** The three integrations that feed this page, by the package name Fleet knows each by. */
export type AiSecuritySource = 'endpoint' | 'claude_code' | 'cursor';
export const AI_SECURITY_SOURCES: readonly AiSecuritySource[] = [
  'endpoint',
  'claude_code',
  'cursor',
];

/** What the source sent for an AI agent to this space in the last 30 days: how many records, and when the newest came. */
export const buildSourceProbeQuery = (source: AiSecuritySource, namespace: string): string => {
  const from = '| WHERE @timestamp >= NOW() - 30 days';
  const probe = {
    endpoint: [
      `FROM ${getEndpointProcessIndex(namespace)}`,
      from,
      '| WHERE process.ai_agent.name IS NOT NULL',
    ],
    claude_code: [`FROM ${getClaudeCodeOtelIndex(namespace)}`, from],
    cursor: [`FROM ${getCursorIndex(namespace)}`, from],
  }[source];
  return [
    SET_UNMAPPED_NULLIFY,
    ...probe,
    '| STATS events = COUNT(*), latest = MAX(@timestamp)',
  ].join('\n');
};
