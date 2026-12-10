/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScopedSessionsRead, SessionKind, SessionSource } from '../sessions/session_summary';
import type { EvidenceSession } from './asset_evidence';
import type { AgentGroup } from './agent_group';

export const AI_AGENT_SESSIONS_INVENTORY_URL =
  '/internal/security_solution/ai_agent_sessions/inventory';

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

/** The session each alert (by alert ID) or finding (by action key) belongs to, as the page joins them. */
export type PlacedSessions = Readonly<Record<string, InventoryAlertSession | undefined>>;

/**
 * The inventory's rows, and every session in the window keyed by ID, with the conversation and launch process each one
 * is found by. The page joins its alerts and findings to these, so it sends nothing.
 */
export interface InventoryReadResponse extends ScopedSessionsRead {
  readonly groups: Readonly<Record<string, InventoryGroup>>;
  readonly sessions: Readonly<Record<string, InventoryAlertSession>>;
  /** A vendor conversation's ID to the session ID. */
  readonly conversations: Readonly<Record<string, string>>;
  /** A process entity ID to the session ID of the launch it started. */
  readonly processes: Readonly<Record<string, string>>;
}
