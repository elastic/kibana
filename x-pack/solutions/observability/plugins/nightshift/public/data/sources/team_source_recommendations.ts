/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { SeenInData } from '@kbn/nightshift-investigations-plugin/common';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type { RecommendedSource } from '@kbn/nightshift-sources-plugin/public';
import { suggestedSource } from '../../pages/ownership/detection_coverage';

/** A recommendation for a team's logs, or for the services nobody owns yet. */
export type TeamRecommendedSource = RecommendedSource & {
  /** The team it is for (a name); absent for the unowned group. */
  team?: string;
  /** The services whose logs it reads. */
  services?: string[];
};

interface TeamLike {
  slug: string;
  name: string;
  services: ReadonlyArray<{ name: string; status: string }>;
}

interface ServiceLike {
  name: string;
  status: string;
  seen_in_data?: SeenInData;
}

const hasLogs = (seen: SeenInData | undefined) =>
  (seen?.signals ?? []).some(({ type }) => type === 'logs');

/**
 * One recommendation per team that covers all the logs of its services, plus one for the services
 * with no owner. A team or group whose logs a source already reads gets none. Ids are stable
 * (`team-<slug>`, `team-unowned`) so a recommendation keeps its place and selection between loads.
 */
export const teamSourceRecommendations = (
  teams: readonly TeamLike[],
  services: readonly ServiceLike[],
  existing: readonly NightshiftSource[]
): TeamRecommendedSource[] => {
  const live = services.filter(({ status }) => status !== 'dismissed');
  const seenOf = new Map(live.map((service) => [service.name, service.seen_in_data]));
  const owned = new Set<string>();
  const out: TeamRecommendedSource[] = [];

  const recommend = (
    id: string,
    label: string,
    names: readonly string[],
    team: string | undefined
  ) => {
    const suggestion = suggestedSource(
      label,
      names.map((name) => ({ name, seen: seenOf.get(name) })),
      existing
    );
    if (!suggestion) {
      return;
    }
    const withLogs = names.filter((name) => hasLogs(seenOf.get(name)));
    out.push({
      id,
      title: suggestion.title,
      description: suggestion.description,
      tags: ['logs'],
      esql: suggestion.esql,
      ...(team ? { team } : {}),
      services: withLogs,
    });
  };

  for (const team of [...teams].sort((a, b) => a.name.localeCompare(b.name))) {
    const names = team.services
      .filter(({ status }) => status !== 'dismissed')
      .map(({ name }) => name);
    names.forEach((name) => owned.add(name));
    recommend(`team-${team.slug}`, team.name, names, team.name);
  }
  recommend(
    'team-unowned',
    i18n.translate('xpack.nightshift.recommendedSources.unownedLabel', {
      defaultMessage: 'Services with no owner',
    }),
    live.map(({ name }) => name).filter((name) => !owned.has(name)),
    undefined
  );
  return out;
};
