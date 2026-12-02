/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import {
  AI_AGENT_CONTEXT_FIELD,
  AI_AGENT_CONTEXT_FIELD_TYPES,
} from '@kbn/entity-store/common/domain/definitions/ai_agent_context';
import {
  getAlertsIndex,
  getEntityAlias,
  SET_UNMAPPED_NULLIFY,
  toList,
} from '../../home/entities_grid/queries/esql';
import { ALERT_OPEN_STATUS_FILTER } from '../../home/entities_grid/queries/alerts';
import {
  AGENT_ALERTS_MAX_ROWS,
  AI_AGENT_ENGINE_TYPE,
  AI_AGENT_ID_PREFIX,
  AI_AGENTS_MAX_ROWS,
  getEndpointProcessIndex,
} from '../constants';
import type { AgentIdentity } from '../types';
import { getLocalUserEntityId } from '../utils';

/** Columns every related-entity read keeps, so one parser reads agents, hosts and users. */
export const ENTITY_ROW_COLUMNS = [
  'entity.id',
  'entity.name',
  'entity.EngineMetadata.Type',
  'entity.source',
  'entity.namespace',
  'entity.lifecycle.first_seen',
  'entity.lifecycle.last_seen',
  'entity.risk.calculated_level',
  'entity.risk.calculated_score_norm',
  'asset.criticality',
  'entity.attributes.watchlists',
  'entity.relationships.acts_on_behalf_of.ids',
  'entity.relationships.resolution.resolved_to',
  'entity.relationships.resolution.risk.calculated_level',
  'entity.relationships.resolution.risk.calculated_score_norm',
  'entity.relationships.depends_on.ids',
  'entity.relationships.owns_inferred.ids',
  'process.ai_agent.name',
  'process.executable',
  'host.id',
  'host.name',
  'user.name',
  'user.email',
  'user.full_name',
  'entity.attributes.mfa_enabled',
  ...Object.keys(AI_AGENT_CONTEXT_FIELD_TYPES).map((key) => `${AI_AGENT_CONTEXT_FIELD}.${key}`),
] as const;

/** `field` holds any of `values`. `IN` returns null on multi-valued fields, so this ORs `MV_CONTAINS`. */
const anyOf = (field: string, values: readonly string[]): string =>
  values.length === 0
    ? 'false'
    : `(${values
        .map((value) => `MV_CONTAINS(${field}, ${escapeStringValue(value)})`)
        .join(' OR ')})`;

/** One row per agent install in the space. */
export const buildAgentInventoryQuery = (spaceId: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.EngineMetadata.Type == "${AI_AGENT_ENGINE_TYPE}"`,
    `| KEEP ${ENTITY_ROW_COLUMNS.join(', ')}`,
    '| SORT entity.lifecycle.last_seen DESC',
    `| LIMIT ${AI_AGENTS_MAX_ROWS}`,
  ].join('\n');

/** Open alerts per agent, read from the agent IDs detection appends to `kibana.alert.entity.id`. */
/** How far back an open high or critical alert counts as suspicious activity. */
export const SUSPICIOUS_ACTIVITY_WINDOW_DAYS = 7;

/** Open alerts per agent, and how many of them are high or critical and from the last 7 days. */
export const buildAgentAlertCountsQuery = (spaceId: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAlertsIndex(spaceId)}`,
    `| WHERE ${ALERT_OPEN_STATUS_FILTER}`,
    '| MV_EXPAND kibana.alert.entity.id',
    `| WHERE STARTS_WITH(kibana.alert.entity.id, "${AI_AGENT_ID_PREFIX}")`,
    `| EVAL is_recent_severe = CASE(kibana.alert.severity IN ("high", "critical") AND @timestamp >= NOW() - ${SUSPICIOUS_ACTIVITY_WINDOW_DAYS} days, 1, 0)`,
    '| STATS alert_count = COUNT(*), recent_severe_count = SUM(is_recent_severe) BY kibana.alert.entity.id',
    `| LIMIT ${AI_AGENTS_MAX_ROWS}`,
  ].join('\n');

export interface AgentContextQueryParams {
  readonly spaceId: string;
  readonly identity: AgentIdentity;
  readonly accountIds: readonly string[];
  readonly dependsOnIds: readonly string[];
}

/**
 * Every row that gives the agent context: the agent itself, its host, the local user it runs as,
 * the user rows of its account, other agents on the host and other agents that name the same
 * account. Nothing here matches on an email: the agent names its account's user ID, and the
 * store's resolution says who that account is.
 */
export const buildAgentContextQuery = ({
  spaceId,
  identity,
  accountIds,
  dependsOnIds,
}: AgentContextQueryParams): string => {
  const { entityId, hostId } = identity;
  // One person's tool has no host or OS user of its own, so it asks only for the people behind it.
  const hasInstall = !identity.isAccountRow;
  const directIds = Array.from(
    new Set([
      entityId,
      ...(hasInstall ? [`host:${hostId}`, getLocalUserEntityId(identity)] : []),
      ...dependsOnIds,
      ...accountIds,
    ])
  );
  const conditions = [
    `entity.id IN (${toList(directIds)})`,
    `(entity.EngineMetadata.Type == "user" AND ${anyOf('entity.relationships.owns_inferred.ids', [
      entityId,
    ])})`,
    ...(hasInstall
      ? [
          `(entity.EngineMetadata.Type == "${AI_AGENT_ENGINE_TYPE}" AND host.id == ${escapeStringValue(
            hostId
          )})`,
        ]
      : []),
  ];
  if (accountIds.length > 0) {
    conditions.push(
      `(entity.EngineMetadata.Type == "${AI_AGENT_ENGINE_TYPE}" AND ${anyOf(
        'entity.relationships.acts_on_behalf_of.ids',
        accountIds
      )})`
    );
  }
  return [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE ${conditions.join('\n  OR ')}`,
    `| KEEP ${ENTITY_ROW_COLUMNS.join(', ')}`,
    '| LIMIT 500',
  ].join('\n');
};

/**
 * The resolution group of each target: the targets, every user row resolved to them, and the agents
 * that name any of those rows as their account. The group is what the store linked, so an agent of
 * the same person through another tool is found without comparing an email.
 */
export const buildGroupQuery = (spaceId: string, targetIds: readonly string[]): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.id IN (${toList(
      targetIds
    )}) OR (entity.EngineMetadata.Type == "user" AND entity.relationships.resolution.resolved_to IN (${toList(
      targetIds
    )}))`,
    `| KEEP ${ENTITY_ROW_COLUMNS.join(', ')}`,
    '| LIMIT 500',
  ].join('\n');

/** The agents whose account is any of these user rows. */
export const buildAgentsForAccountsQuery = (
  spaceId: string,
  accountIds: readonly string[]
): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.EngineMetadata.Type == "${AI_AGENT_ENGINE_TYPE}" AND ${anyOf(
      'entity.relationships.acts_on_behalf_of.ids',
      accountIds
    )}`,
    `| KEEP ${ENTITY_ROW_COLUMNS.join(', ')}`,
    '| LIMIT 500',
  ].join('\n');

/**
 * The user rows whose email is this one, ignoring case. Read when the flyout of a Defend-only agent
 * opens, to show who has that email. It is a lookup for the page to show and links nothing. The
 * email field can hold several values, so the lower-cased column is searched with `MV_CONTAINS`.
 */
export const buildUsersWithEmailQuery = (spaceId: string, email: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    '| WHERE entity.EngineMetadata.Type == "user"',
    '| EVAL email_lower = TO_LOWER(user.email)',
    `| WHERE MV_CONTAINS(email_lower, ${escapeStringValue(email.toLowerCase())})`,
    `| KEEP ${ENTITY_ROW_COLUMNS.join(', ')}`,
    '| LIMIT 50',
  ].join('\n');

/** Rows by ID, used to follow `resolution.resolved_to` to the person's primary row. */
export const buildEntitiesByIdQuery = (
  spaceId: string,
  entityIds: readonly string[],
  limit: number = 100
): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.id IN (${toList(entityIds)})`,
    `| KEEP ${ENTITY_ROW_COLUMNS.join(', ')}`,
    `| LIMIT ${limit}`,
  ].join('\n');

/** The agent's own events: its three identity fields, descendants left out. */
export const agentOwnEventsFilter = ({ agentName, hostId, userName }: AgentIdentity): string =>
  [
    `process.ai_agent.name == ${escapeStringValue(agentName)}`,
    `host.id == ${escapeStringValue(hostId)}`,
    `user.name == ${escapeStringValue(userName)}`,
    '(process.ai_agent.is_descendant IS NULL OR process.ai_agent.is_descendant == false)',
  ].join(' AND ');

/**
 * The account the install last signed in with: the newest email on its own events, and when that
 * event happened. The row's account set can't say this, because it keeps every email the install
 * has ever used.
 */
export const buildSignedInAsQuery = (namespace: string, identity: AgentIdentity): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEndpointProcessIndex(namespace)}`,
    `| WHERE ${agentOwnEventsFilter(identity)} AND process.ai_agent.email IS NOT NULL`,
    '| SORT @timestamp DESC',
    '| KEEP @timestamp, process.ai_agent.email',
    '| LIMIT 1',
  ].join('\n');

/**
 * Open alerts stamped with the agent ID, including alerts on its descendants. "Open" is the same
 * filter the AI security page counts with, so the flyout and the table agree. Detection copies the
 * source event's `tags` onto the alert, so `tags` says whether the alert was built from a
 * generated document.
 */
export const buildAgentAlertsQuery = (spaceId: string, entityId: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAlertsIndex(spaceId)} METADATA _id, _index`,
    `| WHERE MV_CONTAINS(kibana.alert.entity.id, ${escapeStringValue(
      entityId
    )}) AND (${ALERT_OPEN_STATUS_FILTER})`,
    '| KEEP @timestamp, _id, _index, kibana.alert.rule.name, kibana.alert.severity,',
    '    kibana.alert.workflow_status, kibana.alert.risk_score, process.name, user.name, tags',
    '| SORT @timestamp DESC',
    `| LIMIT ${AGENT_ALERTS_MAX_ROWS}`,
  ].join('\n');
