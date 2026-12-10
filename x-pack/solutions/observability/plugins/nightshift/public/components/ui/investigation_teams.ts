/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';

type TeamMetadata = Pick<
  InvestigationMetadata,
  | 'team'
  | 'teams'
  | 'removed_teams'
  | 'affected_teams'
  | 'suggested_owners'
  | 'team_suggestions'
>;

/** The responsible teams of an investigation: its `teams`, or its `team`, minus the ones a person removed. */
export const getInvestigationTeams = (
  metadata: Pick<TeamMetadata, 'team' | 'teams' | 'removed_teams'>
): string[] => {
  const removed = new Set(metadata.removed_teams);
  return [...new Set(metadata.teams?.length ? metadata.teams : [metadata.team])].filter(
    (slug): slug is string => Boolean(slug) && !removed.has(slug as string)
  );
};

/** A team shown in the list cell: confirmed (responsible or impacted) or only suggested. */
export interface InvestigationTeamBadge {
  slug: string;
  /** Unconfirmed owner / suggestion: shown as a dashed "Name?". */
  suggested: boolean;
}

/**
 * Every team on an investigation for the list: responsible and impacted first, then suggested
 * owners and team suggestions that are not already confirmed. Removed teams are left out.
 */
export const getInvestigationTeamBadges = (metadata: TeamMetadata): InvestigationTeamBadge[] => {
  const removed = new Set(metadata.removed_teams ?? []);
  const confirmed = [
    ...new Set([
      ...getInvestigationTeams(metadata),
      ...(metadata.affected_teams ?? []).filter(
        (slug): slug is string => Boolean(slug) && !removed.has(slug)
      ),
    ]),
  ];
  const confirmedSet = new Set(confirmed);
  const suggested = [
    ...new Set([
      ...(metadata.suggested_owners ?? []),
      ...(metadata.team_suggestions ?? []),
    ]),
  ].filter((slug): slug is string => Boolean(slug) && !removed.has(slug) && !confirmedSet.has(slug));

  return [
    ...confirmed.map((slug) => ({ slug, suggested: false as const })),
    ...suggested.map((slug) => ({ slug, suggested: true as const })),
  ];
};
