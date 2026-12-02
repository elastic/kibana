/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AI_AGENT_ENGINE_TYPE } from '../constants';
import type { AgentContext, AgentIdentity, AgentPerson, AgentRow, RelatedEntity } from '../types';
import { getHostEntityId, getLocalUserEntityId } from '../utils';

export interface BuildAgentContextParams {
  readonly identity: AgentIdentity;
  readonly agent?: AgentRow;
  readonly related: readonly RelatedEntity[];
  readonly signedInAs?: string;
  readonly signedInAt?: string;
}

const unique = <T>(values: readonly T[]): T[] => Array.from(new Set(values));

/** `user:{email}@{tool}`: the email in an account's user ID, when no source gave it. */
const emailOfAccountId = (accountId: string): string =>
  accountId.slice('user:'.length, accountId.lastIndexOf('@'));

/**
 * Joins the agent to its wider context. The agent names its account's user ID, the account's row
 * says which person the store linked it to (`resolution.resolved_to`), and that person is the
 * resolution target. Nothing here compares an email: an account with no row, or with no link, has
 * no person.
 */
export const buildAgentContext = ({
  identity,
  agent,
  related,
  signedInAs,
  signedInAt,
}: BuildAgentContextParams): AgentContext => {
  const byId = new Map(related.map((row) => [row.entityId, row]));
  const hasInstall = !identity.isAccountRow;
  const hostIds = new Set([
    ...(hasInstall ? [getHostEntityId(identity)] : []),
    ...(agent?.dependsOnIds ?? []),
  ]);
  const host = hasInstall
    ? related.find((row) => row.engineType === 'host' && hostIds.has(row.entityId))
    : undefined;
  const runsAs = hasInstall
    ? related.find(
        (row) => row.engineType === 'user' && row.ownsInferredIds.includes(identity.entityId)
      ) ?? byId.get(getLocalUserEntityId(identity))
    : undefined;

  const accountIds = agent?.accountIds ?? [];
  const people: AgentPerson[] = accountIds.map((accountId) => {
    const accountRow = byId.get(accountId);
    const target = accountRow?.resolvedTo[0] ? byId.get(accountRow.resolvedTo[0]) : undefined;
    // A row other rows resolve to is the person's target itself, and carries the group's risk.
    const primary = target ?? (accountRow?.groupRiskScore !== undefined ? accountRow : undefined);
    const rows = unique([primary, accountRow].filter((row): row is RelatedEntity => !!row));
    return {
      email: agent?.accountEmails[0] ?? accountRow?.email ?? emailOfAccountId(accountId),
      accountId,
      accountRow,
      primary,
      rows,
      watchlistIds: unique(rows.flatMap((row) => row.watchlistIds)),
    };
  });

  // The person's group: the targets and every row resolved to them. An agent whose account is in it
  // works for the same person, through another tool or on another machine.
  const groupIds = new Set([
    ...accountIds,
    ...people.flatMap((person) => person.rows.map((row) => row.entityId)),
    ...related
      .filter(
        (row) => row.engineType === 'user' && row.resolvedTo.some((id) => groupHasId(people, id))
      )
      .map((row) => row.entityId),
  ]);
  const agentRows = related.filter(
    (row) => row.engineType === AI_AGENT_ENGINE_TYPE && row.entityId !== identity.entityId
  );
  const otherInstallsOnAccount = agentRows.filter((row) =>
    row.accountIds.some((id) => groupIds.has(id))
  );

  return {
    agent,
    host,
    runsAs,
    people,
    otherAgentsOnHost: hasInstall ? agentRows.filter((row) => row.hostId === identity.hostId) : [],
    otherInstallsOnAccount,
    signedInAs,
    signedInAt: signedInAs ? signedInAt : undefined,
  };
};

const groupHasId = (people: readonly AgentPerson[], id: string): boolean =>
  people.some((person) => person.primary?.entityId === id || person.accountId === id);
