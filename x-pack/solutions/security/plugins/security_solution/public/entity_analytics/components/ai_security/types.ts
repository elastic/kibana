/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RiskSeverity } from '../../../../common/search_strategy';
import type { CriticalityLevelWithUnassigned } from '../../../../common/entity_analytics/asset_criticality/types';

/** The three fields of the install ID `ai_agent:{process.ai_agent.name}@{host.id}@{user.name}`. */
export interface AgentIdentity {
  readonly entityId: string;
  readonly agentName: string;
  readonly hostId: string;
  readonly userName: string;
  /** True for one person's tool, like Avery's Claude. It has no host and no OS user, so both are empty. */
  readonly isAccountRow?: boolean;
}

/** One agent install, read from its Entity Store row. */
export interface AgentRow extends AgentIdentity {
  readonly entityName?: string;
  readonly hostName?: string;
  readonly executable?: string;
  readonly version?: string;
  readonly firstSeen?: string;
  readonly lastSeen?: string;
  readonly riskLevel?: RiskSeverity;
  readonly riskScore?: number;
  readonly criticality?: CriticalityLevelWithUnassigned;
  readonly watchlistIds: readonly string[];
  /** The account's email as its source reported it (`user.email` on the row). An install has none. */
  readonly accountEmails: readonly string[];
  /**
   * The user ID of the account the agent works for (`acts_on_behalf_of.ids`), which the agent
   * definition builds at extraction. The row may not exist: a Defend-only customer has none.
   */
  readonly accountIds: readonly string[];
  readonly dependsOnIds: readonly string[];
  readonly dataSources: readonly string[];
  /** Facts the AI agent context maintainer copies onto the row. Absent until it has run. */
  readonly storeContext?: AgentStoreContext;
}

/** `entity.attributes.ai_agent_activity`: the agent's sessions over the last 30 days. */
/** What the agent's session summaries say about the last 30 days. Set by the page from one read. */
export interface AgentSessionStats {
  /** Sessions the vendor reported, plus launches Defend saw. */
  readonly sessions: number;
  /** The launches among them: Defend saw the process tree and no vendor session ID joins it. */
  readonly launches: number;
  /** Which sources saw the agent's sessions: `endpoint`, `claude_code`, `cursor`. */
  readonly sources: readonly string[];
  /** Sessions started by a schedule or a script, with nobody at the keyboard. */
  readonly unattendedSessions: number;
  readonly lastSessionAt?: string;
  /** The hosts the agent's sessions ran on. A session only telemetry saw names none. */
  readonly machines: ReadonlyArray<{ readonly hostId: string; readonly hostName?: string }>;
}

/** `entity.attributes.ai_agent_context`: facts about related entities, kept on the agent row. */
export interface AgentStoreContext {
  /** Watchlists of the people the agent acts for, across their resolution groups. */
  readonly personWatchlistIds: readonly string[];
  readonly personCriticality?: CriticalityLevelWithUnassigned;
  /** False if any person has MFA off, absent if no person row reports it. */
  readonly personMfaEnabled?: boolean;
  readonly hostCriticality?: CriticalityLevelWithUnassigned;
  /** Other installs that act for the same account. */
  readonly sharedAccountInstalls?: number;
  readonly computedAt: string;
}

/** A person an install acts for, read from their resolved primary user row. */
export interface InventoryPerson {
  readonly entityId: string;
  /** `user.full_name`, else `entity.name`. */
  readonly name: string;
  readonly emails: readonly string[];
  readonly watchlistIds: readonly string[];
}

/** The account an agent works for: its email, and the person the store has linked it to, if any. */
export interface SignedInAccount {
  /** The person: the resolution target of the account's user row. Absent when nothing is linked. */
  readonly person?: InventoryPerson;
  /** The account's email as its source reported it. */
  readonly emails: readonly string[];
  /** False when the store has no user row for the account, which is what a Defend-only customer has. */
  readonly hasAccountRow: boolean;
}

export interface AgentInventoryRow extends AgentRow {
  /** Entity Store holds a row for the agent. False for an agent only the session summaries name. */
  readonly hasStoreRow: boolean;
  readonly alertCount: number;
  /** Open high or critical alerts from the last 7 days: the "Suspicious activity" signal. */
  readonly recentSevereAlertCount: number;
  /** From the agent's session summaries. Absent when the session maintainer is off for the space. */
  readonly sessionStats?: AgentSessionStats;
  /** Resolved people first, then emails no person row claims. */
  readonly accounts: readonly SignedInAccount[];
}

/** A host, user or agent row related to the agent. */
export interface RelatedEntity {
  readonly entityId: string;
  readonly engineType: string;
  readonly name?: string;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly userName?: string;
  readonly email?: string;
  readonly fullName?: string;
  readonly namespace?: string;
  readonly source?: string;
  readonly lastSeen?: string;
  readonly riskLevel?: RiskSeverity;
  readonly riskScore?: number;
  readonly criticality?: CriticalityLevelWithUnassigned;
  readonly watchlistIds: readonly string[];
  readonly resolvedTo: readonly string[];
  /** The risk of the row's whole resolution group, which the store keeps on the group's target. */
  readonly groupRiskLevel?: RiskSeverity;
  readonly groupRiskScore?: number;
  readonly accountIds: readonly string[];
  readonly ownsInferredIds: readonly string[];
  readonly agentName?: string;
  readonly mfaEnabled?: boolean;
}

/** One account an agent works for, and the person the store links it to. */
export interface AgentPerson {
  /** The account's email, as its source reported it. */
  readonly email: string;
  /** The account's user ID, which the agent names. */
  readonly accountId?: string;
  /** The account's user row. Absent for a Defend-only customer, whose account has none. */
  readonly accountRow?: RelatedEntity;
  /** The person: the account row's resolution target. Absent when nothing is linked. */
  readonly primary?: RelatedEntity;
  /** The account row and the person's rows, the person first. */
  readonly rows: readonly RelatedEntity[];
  readonly watchlistIds: readonly string[];
}

/** A user row whose email matches an account's, shown through its resolution target. */
export interface UserWithEmail {
  /** The person: the resolution target of the matched rows, or the row itself when none. */
  readonly target: RelatedEntity;
  /** The matched rows that resolve to it. */
  readonly matchedIds: readonly string[];
}

export interface AgentContext {
  readonly agent?: AgentRow;
  readonly host?: RelatedEntity;
  readonly runsAs?: RelatedEntity;
  readonly people: readonly AgentPerson[];
  readonly otherAgentsOnHost: readonly RelatedEntity[];
  /** Other agents that work for the same person, by the store's resolution of their accounts. */
  readonly otherInstallsOnAccount: readonly RelatedEntity[];
  /** Newest `process.ai_agent.email` on the agent's own events. */
  readonly signedInAs?: string;
  /** When the event that carried `signedInAs` happened. */
  readonly signedInAt?: string;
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
