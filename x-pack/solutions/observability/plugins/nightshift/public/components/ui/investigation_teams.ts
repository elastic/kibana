/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';

type TeamMetadata = Pick<
  InvestigationMetadata,
  'team' | 'teams' | 'removed_teams' | 'affected_teams' | 'suggested_owners' | 'team_suggestions'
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

/** The two columns teams are split into on Investigations. */
export type InvestigationTeamRole = 'responsible' | 'impacted';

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
export const getInvestigationTeamBadges = (
  metadata: TeamMetadata,
  role?: InvestigationTeamRole
): InvestigationTeamBadge[] => {
  const removed = new Set(metadata.removed_teams ?? []);
  const responsible = getInvestigationTeams(metadata);
  const impacted = (metadata.affected_teams ?? []).filter(
    (slug): slug is string => Boolean(slug) && !removed.has(slug)
  );
  const confirmed = [
    ...new Set(
      role === 'responsible'
        ? responsible
        : role === 'impacted'
          ? impacted
          : [...responsible, ...impacted]
    ),
  ];
  const confirmedSet = new Set(confirmed);
  // Suggested owners would be responsible; suggested teams own the impacted services.
  const suggestedSlugs =
    role === 'responsible'
      ? (metadata.suggested_owners ?? [])
      : role === 'impacted'
        ? (metadata.team_suggestions ?? [])
        : [...(metadata.suggested_owners ?? []), ...(metadata.team_suggestions ?? [])];
  const suggested = [...new Set(suggestedSlugs)].filter(
    (slug): slug is string => Boolean(slug) && !removed.has(slug) && !confirmedSet.has(slug)
  );

  return [
    ...confirmed.map((slug) => ({ slug, suggested: false as const })),
    ...suggested.map((slug) => ({ slug, suggested: true as const })),
  ];
};
