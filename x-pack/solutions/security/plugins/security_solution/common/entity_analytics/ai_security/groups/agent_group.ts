/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What an agent grouping is made from:
 * - `hosted`: the vendor's own agent ID, for an agent that runs in the vendor's service.
 * - `account`: the tool and the account, where the source reported an account ("Avery's Claude Code").
 * - `install`: the tool, the machine and the OS user, where no source reported an account.
 */
export type AgentGroupKind = 'hosted' | 'account' | 'install';

export interface AgentGroupInput {
  /** `gen_ai.agent.name`: `claude_code`, `cursor`. */
  readonly toolName: string;
  /** `gen_ai.agent.id`, present only when the source gave an agent ID. */
  readonly agentId?: string;
  /** The account email as a source reported it. */
  readonly requesterEmail?: string;
  readonly hostId?: string;
  /** The OS user the tool ran as. */
  readonly userName?: string;
}

export interface AgentGroup {
  /** A key the page uses to group sessions. Nothing stores it, so it can change as sources do. */
  readonly key: string;
  readonly kind: AgentGroupKind;
}

/**
 * The grouping a session belongs to, worked out from the session alone. Nothing here reads Entity
 * Store or joins by a name or a time. A session no source tied to an agent ID, an account or a
 * machine belongs to no grouping and is still listed under Sessions.
 */
export const getAgentGroup = ({
  toolName,
  agentId,
  requesterEmail,
  hostId,
  userName,
}: AgentGroupInput): AgentGroup | undefined => {
  if (!toolName) return undefined;
  if (agentId) return { key: `hosted|${toolName}|${agentId}`, kind: 'hosted' };
  if (requesterEmail) {
    return { key: `account|${toolName}|${requesterEmail.trim().toLowerCase()}`, kind: 'account' };
  }
  if (hostId || userName) {
    return { key: `install|${toolName}|${hostId ?? ''}|${userName ?? ''}`, kind: 'install' };
  }
  return undefined;
};
