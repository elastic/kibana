/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAiAgentContextFieldPath } from '@kbn/entity-store/common/domain/definitions/ai_agent_context';
import { getAiAgentActivityFieldPath } from '@kbn/entity-store/common/domain/definitions/ai_agent_activity';
import type {
  AgentActivityProfile,
  AgentAlert,
  AgentRow,
  AgentStoreContext,
  InventoryPerson,
  RelatedEntity,
} from '../types';
import {
  firstString,
  isMockRow,
  isTelemetryAgentId,
  parseAgentId,
  parseAgentVersion,
  toBoolean,
  toCriticality,
  toNumber,
  toRiskLevel,
  toStringArray,
} from '../utils';

type EsqlRecord = Record<string, unknown>;

export const toRelatedEntity = (row: EsqlRecord): RelatedEntity | undefined => {
  const entityId = firstString(row['entity.id']);
  const engineType = firstString(row['entity.EngineMetadata.Type']);
  if (!entityId || !engineType) return undefined;
  return {
    entityId,
    engineType,
    name: firstString(row['entity.name']),
    hostId: firstString(row['host.id']),
    hostName: firstString(row['host.name']),
    userName: firstString(row['user.name']),
    email: firstString(row['user.email']),
    fullName: firstString(row['user.full_name']),
    namespace: firstString(row['entity.namespace']),
    source: firstString(row['entity.source']),
    lastSeen: firstString(row['entity.lifecycle.last_seen']),
    riskLevel: toRiskLevel(row['entity.risk.calculated_level']),
    riskScore: toNumber(row['entity.risk.calculated_score_norm']),
    criticality: toCriticality(row['asset.criticality']),
    watchlistIds: toStringArray(row['entity.attributes.watchlists']),
    resolvedTo: toStringArray(row['entity.relationships.resolution.resolved_to']),
    accountEmails: toStringArray(
      row['entity.relationships.acts_on_behalf_of.raw_identifiers.user.email']
    ),
    accountIds: toStringArray(row['entity.relationships.acts_on_behalf_of.ids']),
    ownsInferredIds: toStringArray(row['entity.relationships.owns_inferred.ids']),
    agentName: firstString(row['process.ai_agent.name']),
    mfaEnabled: toBoolean(row['entity.attributes.mfa_enabled']),
  };
};

/** The facts the AI agent context maintainer wrote, or undefined before its first run. */
export const toAgentStoreContext = (row: EsqlRecord): AgentStoreContext | undefined => {
  const computedAt = firstString(row[getAiAgentContextFieldPath('computed_at')]);
  if (!computedAt) return undefined;
  return {
    personWatchlistIds: toStringArray(row[getAiAgentContextFieldPath('person_watchlists')]),
    personCriticality: toCriticality(row[getAiAgentContextFieldPath('person_criticality')]),
    personMfaEnabled: toBoolean(row[getAiAgentContextFieldPath('person_mfa_enabled')]),
    hostCriticality: toCriticality(row[getAiAgentContextFieldPath('host_criticality')]),
    sharedAccountInstalls: toNumber(row[getAiAgentContextFieldPath('shared_account_installs')]),
    computedAt,
  };
};

/** The sessions the AI agent activity maintainer counted, or undefined before its first run. */
export const toAgentActivityProfile = (row: EsqlRecord): AgentActivityProfile | undefined => {
  const computedAt = firstString(row[getAiAgentActivityFieldPath('computed_at')]);
  const sessions = toNumber(row[getAiAgentActivityFieldPath('sessions')]);
  if (!computedAt || sessions === undefined) return undefined;
  return {
    sessions,
    activeDays: toNumber(row[getAiAgentActivityFieldPath('active_days')]),
    unattendedSessions: toNumber(row[getAiAgentActivityFieldPath('unattended_sessions')]),
    permissionBypassSessions: toNumber(
      row[getAiAgentActivityFieldPath('permission_bypass_sessions')]
    ),
    computedAt,
  };
};

/**
 * Reads an agent row. The identity comes from the row's fields, falling back to the install ID, so
 * a row written before a field was retained still shows.
 */
export const toAgentRow = (row: EsqlRecord): AgentRow | undefined => {
  const entityId = firstString(row['entity.id']);
  if (!entityId) return undefined;
  const parsed = parseAgentId(entityId);
  const agentName = firstString(row['process.ai_agent.name']) ?? parsed?.agentName;
  const hostId = firstString(row['host.id']) ?? parsed?.hostId;
  const userName = firstString(row['user.name']) ?? parsed?.userName;
  const telemetryOnly = !parsed && isTelemetryAgentId(entityId);
  if (!agentName || (!telemetryOnly && (!hostId || !userName))) return undefined;
  const executable = firstString(row['process.executable']);
  return {
    entityId,
    agentName,
    hostId: hostId ?? '',
    userName: userName ?? '',
    telemetryOnly: telemetryOnly || undefined,
    resolvedTo: toStringArray(row['entity.relationships.resolution.resolved_to'])[0],
    groupRiskLevel: toRiskLevel(row['entity.relationships.resolution.risk.calculated_level']),
    groupRiskScore: toNumber(row['entity.relationships.resolution.risk.calculated_score_norm']),
    entityName: firstString(row['entity.name']),
    hostName: firstString(row['host.name']),
    executable,
    version: parseAgentVersion(executable),
    firstSeen: firstString(row['entity.lifecycle.first_seen']),
    lastSeen: firstString(row['entity.lifecycle.last_seen']),
    riskLevel: toRiskLevel(row['entity.risk.calculated_level']),
    riskScore: toNumber(row['entity.risk.calculated_score_norm']),
    criticality: toCriticality(row['asset.criticality']),
    watchlistIds: toStringArray(row['entity.attributes.watchlists']),
    accountEmails: toStringArray(
      row['entity.relationships.acts_on_behalf_of.raw_identifiers.user.email']
    ),
    accountIds: toStringArray(row['entity.relationships.acts_on_behalf_of.ids']),
    dependsOnIds: toStringArray(row['entity.relationships.depends_on.ids']),
    dataSources: toStringArray(row['entity.source']),
    storeContext: toAgentStoreContext(row),
    activityProfile: toAgentActivityProfile(row),
  };
};

/** A person's primary user row, named by `user.full_name`, then `entity.name`, then email. */
export const toInventoryPerson = (row: EsqlRecord): InventoryPerson | undefined => {
  const entityId = firstString(row['entity.id']);
  if (!entityId) return undefined;
  const emails = toStringArray(row['user.email']);
  return {
    entityId,
    name:
      firstString(row['user.full_name']) ??
      firstString(row['entity.name']) ??
      emails[0] ??
      entityId,
    emails,
    watchlistIds: toStringArray(row['entity.attributes.watchlists']),
  };
};

export const toAgentAlert = (row: EsqlRecord): AgentAlert | undefined => {
  const id = firstString(row._id);
  const index = firstString(row._index);
  const timestamp = firstString(row['@timestamp']);
  if (!id || !index || !timestamp) return undefined;
  return {
    id,
    index,
    timestamp,
    ruleName: firstString(row['kibana.alert.rule.name']),
    severity: firstString(row['kibana.alert.severity']),
    status: firstString(row['kibana.alert.workflow_status']),
    riskScore: toNumber(row['kibana.alert.risk_score']),
    processName: firstString(row['process.name']),
    userName: firstString(row['user.name']),
    isMock: isMockRow(row),
  };
};

export const isDefined = <T>(value: T | undefined): value is T => value !== undefined;
