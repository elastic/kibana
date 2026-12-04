/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../policies/policy_types';
import type { ScopedSessionsRead, SessionKind, SessionSource } from '../sessions/session_summary';
import type { AlertEvidence, EvidenceSession } from './asset_evidence';
import type { AgentGroup } from './agent_group';

export const AI_AGENT_SESSIONS_INVENTORY_URL =
  '/internal/security_solution/ai_agent_sessions/inventory';

export const INVENTORY_MAX_ALERTS = 1_000;
export const INVENTORY_MAX_FINDINGS = 5_000;
export const INVENTORY_MAX_ANCESTORS = 128;

export type InventoryAlertReference = AlertEvidence & { readonly alertId: string };
export type InventoryFindingReference = Pick<
  PolicyFinding,
  'actionKey' | 'conversationId' | 'processEntityId' | 'hostId'
>;

export interface InventoryReadRequest {
  readonly alerts: readonly InventoryAlertReference[];
  readonly findings: readonly InventoryFindingReference[];
}

export interface InventoryGroup extends AgentGroup {
  readonly toolName: string;
  readonly agentId?: string;
  readonly accountEmail?: string;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly userName?: string;
  readonly lastSeen: string;
  readonly sources: readonly SessionSource[];
  readonly counts: Readonly<Partial<Record<SessionKind, number>>>;
  readonly unattendedSessions: number;
  readonly machines: ReadonlyArray<{ readonly hostId: string; readonly hostName?: string }>;
  readonly mockOnly: boolean;
}

export interface InventoryFindingSession extends EvidenceSession {
  readonly toolName: string;
  readonly isMock: boolean;
}

/** The launch facts required to rank and label an alert lead before reading that session by ID. */
export interface InventoryAlertSession extends InventoryFindingSession {
  readonly start: string;
  readonly kind: SessionKind;
  readonly sources: readonly SessionSource[];
  readonly hostName?: string;
  readonly requesterEmail?: string;
}

export interface InventoryReadResponse extends ScopedSessionsRead {
  readonly groups: Readonly<Record<string, InventoryGroup>>;
  readonly alerts: Readonly<Record<string, InventoryAlertSession | undefined>>;
  readonly findings: Readonly<Record<string, InventoryFindingSession | undefined>>;
}
