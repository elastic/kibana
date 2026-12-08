/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';

type TeamMetadata = Pick<InvestigationMetadata, 'team' | 'teams' | 'removed_teams'>;

/** The teams of an investigation: its `teams`, or its `team`, minus the ones a person removed. */
export const getInvestigationTeams = (metadata: TeamMetadata): string[] => {
  const removed = new Set(metadata.removed_teams);
  return [...new Set(metadata.teams?.length ? metadata.teams : [metadata.team])].filter(
    (slug): slug is string => Boolean(slug) && !removed.has(slug as string)
  );
};

export interface TeamCoverage {
  /** Investigations with no team. */
  noTeam: number;
  /** The first investigation with no team, for "Review". */
  firstToReview?: string;
}

export const getTeamCoverage = (
  investigations: Array<{ id: string; metadata: TeamMetadata }>
): TeamCoverage => {
  const coverage: TeamCoverage = { noTeam: 0 };
  for (const { id, metadata } of investigations) {
    if (getInvestigationTeams(metadata).length === 0) {
      coverage.noTeam++;
      coverage.firstToReview ??= id;
    }
  }
  return coverage;
};
