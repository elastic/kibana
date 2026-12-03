/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getAiAgentSessionIndex } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { getEntityAlias, SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { SESSION_COLUMNS } from '../sessions/session_records';
import { SESSION_LIST_MAX_ROWS } from './session_summary_queries';

/** The user rows of one person: the resolution target and every row resolved to it. */
export const buildPersonGroupQuery = (spaceId: string, targetId: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.EngineMetadata.Type == "user" AND (entity.id == ${escapeStringValue(
      targetId
    )} OR MV_CONTAINS(entity.relationships.resolution.resolved_to, ${escapeStringValue(
      targetId
    )}))`,
    '| KEEP entity.id, entity.namespace, user.email',
    '| LIMIT 100',
  ].join('\n');

/** What of the summaries a flyout asks for: some accounts, some emails of any tool, a machine or an OS user. */
export interface AiToolSessionsFilter {
  /** A tool and the account email the vendor reported. */
  readonly accounts?: ReadonlyArray<{ readonly tool: string; readonly email: string }>;
  /** Emails of any tool, for an account the store has no vendor row for. */
  readonly emails?: readonly string[];
  readonly hostId?: string;
  readonly hostName?: string;
  /** The OS user a tool ran as, where there is no account. */
  readonly userName?: string;
}

const clauses = ({
  accounts = [],
  emails = [],
  hostId,
  hostName,
  userName,
}: AiToolSessionsFilter) => [
  ...accounts.map(
    ({ tool, email }) =>
      `(gen_ai.agent.name == ${escapeStringValue(tool)} AND requester_lower == ${escapeStringValue(
        email.toLowerCase()
      )})`
  ),
  ...emails.map((email) => `requester_lower == ${escapeStringValue(email.toLowerCase())}`),
  ...(hostId ? [`host.id == ${escapeStringValue(hostId)}`] : []),
  ...(!hostId && hostName ? [`host.name == ${escapeStringValue(hostName)}`] : []),
  ...(userName ? [`user.name == ${escapeStringValue(userName)}`] : []),
];

/** The sessions in the window that match any of the filter's parts, newest first. */
export const buildAiToolSessionsQuery = (
  namespace: string,
  from: string,
  filter: AiToolSessionsFilter
): string => {
  const any = clauses(filter);
  return [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAiAgentSessionIndex(namespace)}`,
    `| WHERE event.start >= ${escapeStringValue(from)}`,
    '| EVAL requester_lower = TO_LOWER(ai_agent_session.requester_email)',
    `| WHERE ${any.length > 0 ? any.join(' OR ') : 'false'}`,
    '| SORT event.start DESC',
    `| LIMIT ${Math.min(200, SESSION_LIST_MAX_ROWS)}`,
    `| KEEP ${SESSION_COLUMNS.join(', ')}`,
  ].join('\n');
};

/** The alert IDs in the latest risk score of an entity: what its risk is made of. */
export const buildLatestRiskInputsQuery = (spaceId: string, entityId: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM risk-score.risk-score-${spaceId}`,
    `| WHERE user.name == ${escapeStringValue(entityId)} OR host.name == ${escapeStringValue(
      entityId
    )}`,
    '| SORT @timestamp DESC',
    '| LIMIT 1',
    '| KEEP @timestamp, user.risk.inputs.id, host.risk.inputs.id',
  ].join('\n');
