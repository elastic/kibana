/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';

/** `team: null` clears the team. Either way a person made the choice, so automation leaves it. */
export const setInvestigationTeamRequestSchema = z.object({
  team: z.string().min(1).max(200).nullable(),
  /**
   * Hand the team back to the ownership records: the person's choice is forgotten and the team is
   * worked out from the services again. `team` is ignored.
   */
  automatic: z.boolean().optional(),
  /**
   * Every team the investigation belongs to. When given, `team` becomes the first of them (or
   * none) and the rest are kept alongside it.
   */
  teams: z.array(z.string().min(1).max(200)).max(20).optional(),
  /** Suggested teams a person dismissed, so they are not suggested again. */
  removed_teams: z.array(z.string().min(1).max(200)).max(50).optional(),
});
export type SetInvestigationTeamRequest = z.infer<typeof setInvestigationTeamRequestSchema>;

export interface SetInvestigationTeamResponse {
  conversation_id: string;
  team?: string;
  previous_team?: string;
}

/** Written to the timeline when a person changes the team, so the agent keeps their decision. */
export const INVESTIGATION_TEAM_CHANGED_EVENT_TYPE = 'investigation_team_changed' as const;

export const investigationTeamChangedEventSchema = z.object({
  team: z.string().optional(),
  previous_team: z.string().optional(),
});

export type InvestigationTeamChangedEventData = z.infer<typeof investigationTeamChangedEventSchema>;

/** All the teams an investigation belongs to: its main team first, then the others. */
export const investigationTeams = (metadata: { team?: string; teams?: string[] }): string[] =>
  [...new Set([metadata.team, ...(metadata.teams ?? [])].filter(Boolean))] as string[];

/** Lowercase, trimmed service names, so filtering and counting agree on spelling. */
export const normalizeServiceName = (name: string): string => name.trim().toLowerCase();
