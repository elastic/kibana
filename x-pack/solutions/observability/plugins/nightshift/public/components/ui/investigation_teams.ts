/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';

type TeamMetadata = Pick<
  InvestigationMetadata,
  'team' | 'teams' | 'team_status' | 'team_suggestions' | 'removed_teams'
>;

export interface InvestigationTeam {
  slug: string;
  /** Not accepted yet: shown dashed, and never counted as the owner. */
  isSuggested: boolean;
}

/**
 * The teams of an investigation. A team is accepted when its record is accepted and the
 * investigation's own `team` / `teams` field names it. It is suggested when the investigation says
 * so (`team_status`), when the team's record is not accepted yet, or when it only appears in
 * `team_suggestions`.
 *
 * @param recordStatus the status of each team's record, by slug; a team without one counts as accepted
 */
export const getInvestigationTeams = (
  metadata: TeamMetadata,
  recordStatus: ReadonlyMap<string, string>
): InvestigationTeam[] => {
  const named = [...new Set(metadata.teams?.length ? metadata.teams : [metadata.team])].filter(
    (slug): slug is string => Boolean(slug)
  );
  const teams = named.map((slug) => ({
    slug,
    isSuggested:
      recordStatus.get(slug) === 'suggested' ||
      // `team_status` describes `team`; a person adding a team to `teams` accepted it.
      (slug === metadata.team && metadata.team_status === 'suggested' && !metadata.teams?.length),
  }));
  const removed = new Set(metadata.removed_teams);
  for (const slug of metadata.team_suggestions ?? []) {
    if (!named.includes(slug) && !removed.has(slug) && !teams.some((team) => team.slug === slug)) {
      teams.push({ slug, isSuggested: true });
    }
  }
  return teams;
};

export interface TeamCoverage {
  /** Investigations with no accepted team. */
  noAccepted: number;
  /** Of those, the ones that have a suggested team. */
  suggested: number;
  /** The first investigation with no accepted team, for "Review". */
  firstToReview?: string;
}

export const getTeamCoverage = (
  investigations: Array<{ id: string; metadata: TeamMetadata }>,
  recordStatus: ReadonlyMap<string, string>
): TeamCoverage => {
  const coverage: TeamCoverage = { noAccepted: 0, suggested: 0 };
  for (const { id, metadata } of investigations) {
    const teams = getInvestigationTeams(metadata, recordStatus);
    if (teams.some((team) => !team.isSuggested)) {
      continue;
    }
    coverage.noAccepted++;
    coverage.firstToReview ??= id;
    if (teams.length > 0) {
      coverage.suggested++;
    }
  }
  return coverage;
};
