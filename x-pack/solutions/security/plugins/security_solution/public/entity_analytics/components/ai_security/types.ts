/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CriticalityLevel } from '../../../../common/entity_analytics/asset_criticality/types';
import type { RiskSeverity } from '../../../../common/search_strategy';
import type { AgentGroup } from '../../../../common/entity_analytics/ai_security/groups/agent_group';
import type { SessionKind } from '../../../../common/entity_analytics/ai_security/sessions/session_summary';

/**
 * The tool and where it ran, as the session reads need them: the vendor tool, the machine and the OS
 * user. It names no entity. `entityId` is the key of the grouping the session belongs to.
 */
export interface AgentIdentity {
  readonly entityId: string;
  readonly agentName: string;
  readonly hostId: string;
  readonly userName: string;
}

/** A person in the store, read through the requester's user row. */
export interface InventoryPerson {
  readonly provider?: string;
  readonly providerUserId?: string;
  readonly entityId: string;
  /** `user.full_name`, else `entity.name`. */
  readonly name: string;
  readonly emails: readonly string[];
  readonly criticality?: CriticalityLevel;
}

/** The person's group risk, which the store keeps on the target of the account's resolution. */
export interface PersonRisk {
  readonly score: number;
  readonly level?: RiskSeverity;
}

/** One row of the Agents tab: sessions grouped by `getAgentGroup`. Nothing stores it. */
export interface AgentGroupRow extends AgentGroup {
  readonly toolName: string;
  /** The vendor's own agent ID, for a hosted agent. */
  readonly agentId?: string;
  readonly accountEmail?: string;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly userName?: string;
  /** Which sources saw the group's sessions: `endpoint`, `claude_code`, `cursor`. */
  readonly sources: readonly string[];
  readonly lastSeen?: string;
  /** Sessions in the window by kind. Kinds are never added together. */
  readonly counts: Readonly<Partial<Record<SessionKind, number>>>;
  readonly unattendedSessions: number;
  readonly machines: ReadonlyArray<{ readonly hostId: string; readonly hostName?: string }>;
  /** Every session of the grouping came from generated records. */
  readonly mockOnly?: boolean;
  /** Open alerts that fired in the group's sessions. */
  readonly openAlerts: number;
  /** Open high or critical alerts from the last 7 days. */
  readonly recentSevereAlerts: number;
  /** With Entity Store on: the person the account's user row resolves to. */
  readonly person?: InventoryPerson;
  readonly personRisk?: PersonRisk;
  /** With Entity Store on: the account's user row, which the flyout opens. */
  readonly accountEntityId?: string;
}

export interface AgentAlert {
  readonly id: string;
  readonly index: string;
  readonly timestamp: string;
  readonly ruleName?: string;
  readonly severity?: string;
  readonly status?: string;
  readonly riskScore?: number;
  readonly processName?: string;
  readonly userName?: string;
  /** The source event was generated (`poc-mock`); detection copies its `tags` onto the alert. */
  readonly isMock: boolean;
}
