/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getApproval,
  hasApprovalFlag,
  type ApprovedLists,
} from '../../../../../common/entity_analytics/ai_security/approved/approval';
import type { AgentGroupRow } from '../types';

export const AI_AGENT_TILE_IDS = ['suspiciousActivity', 'unsanctioned'] as const;
export type AiAgentTileId = (typeof AI_AGENT_TILE_IDS)[number];

export interface TileContext {
  /** The approved lists, once set up. Without them nothing is called unsanctioned. */
  readonly approvedLists?: ApprovedLists;
}

/** What the approved lists say about a grouping: its tool, and the domain of its account. */
export const getRowApproval = (
  { toolName, accountEmail, sources }: Pick<AgentGroupRow, 'toolName' | 'accountEmail' | 'sources'>,
  approvedLists: ApprovedLists | undefined
) => getApproval({ tool: toolName, email: accountEmail }, approvedLists, sources);

/** An open high or critical alert from the last 7 days. */
export const hasSuspiciousActivity = ({
  recentSevereAlerts,
}: Pick<AgentGroupRow, 'recentSevereAlerts'>): boolean => recentSevereAlerts > 0;

/** A scheduled or scripted session in the window. Shown as a badge on the row. */
export const runsUnattended = ({ unattendedSessions }: Pick<AgentGroupRow, 'unattendedSessions'>) =>
  unattendedSessions > 0;

/** Whether a grouping is one of the tile's: the tile's count and its table filter. */
export const matchesTile = (
  tileId: AiAgentTileId,
  row: AgentGroupRow,
  { approvedLists }: TileContext
): boolean => {
  switch (tileId) {
    case 'suspiciousActivity':
      return hasSuspiciousActivity(row);
    case 'unsanctioned':
      return !!approvedLists && hasApprovalFlag(getRowApproval(row, approvedLists));
  }
};

/** Everything the page search matches: tool, account, person, machine, OS user and vendor agent ID. */
export const getSearchText = (row: AgentGroupRow): string =>
  [
    row.toolName,
    row.accountEmail,
    row.person?.name,
    ...(row.person?.emails ?? []),
    row.hostName,
    row.hostId,
    row.userName,
    row.agentId,
    ...row.machines.flatMap(({ hostId, hostName }) => [hostId, hostName]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

/** Rows whose search text holds every word of the query. */
export const filterBySearch = (
  rows: readonly AgentGroupRow[],
  query: string
): readonly AgentGroupRow[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = getSearchText(row);
    return words.every((word) => text.includes(word));
  });
};
