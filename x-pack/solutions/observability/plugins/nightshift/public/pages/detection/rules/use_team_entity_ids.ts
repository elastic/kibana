/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionEntity } from '@kbn/significant-events-plugin/common';
import { useMemo } from 'react';
import { useDetectionEntities } from '../../../data/detection_entities/use_detection_entities';
import { useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import type { DetectionTimeRange } from '../use_detection_time_range';

interface TeamWithServices {
  slug: string;
  services: Array<{ name: string; status: string; telemetry_names?: string[] }>;
}

/**
 * Rules belong to the services they watch, not to teams, so a team's rules are the rules of the
 * detection entities that match a service the team owns (by name or telemetry name).
 */
export const entityIdsForTeams = (
  slugs: string[],
  teams: TeamWithServices[],
  entities: Array<Pick<DetectionEntity, 'id' | 'name'>>
): string[] => {
  const names = new Set<string>();
  for (const team of teams) {
    if (!slugs.includes(team.slug)) continue;
    for (const service of team.services) {
      if (service.status === 'dismissed') continue;
      [service.name, ...(service.telemetry_names ?? [])].forEach((name) =>
        names.add(name.toLowerCase())
      );
    }
  }
  return entities.filter(({ name }) => names.has(name.toLowerCase())).map(({ id }) => id);
};

export const useTeamEntityIds = (slugs: string[], timeRange: DetectionTimeRange) => {
  const teams = useOwnershipTeams({ enabled: slugs.length > 0 });
  const entities = useDetectionEntities(timeRange);
  const entityIds = useMemo(
    () => entityIdsForTeams(slugs, teams.data?.teams ?? [], entities.data?.entities ?? []),
    [slugs, teams.data, entities.data]
  );
  return { entityIds, isResolving: slugs.length > 0 && (teams.isLoading || entities.isLoading) };
};
