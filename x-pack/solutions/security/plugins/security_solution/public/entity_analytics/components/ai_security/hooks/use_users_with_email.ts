/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { buildEntitiesByIdQuery, buildUsersWithEmailQuery } from '../queries/agent_queries';
import { isDefined, toRelatedEntity } from '../queries/parse_rows';
import type { RelatedEntity, UserWithEmail } from '../types';
import { esqlRecords } from './use_ai_agents';

/**
 * Groups the user rows that matched an email by the person they resolve to, so two rows the store
 * linked show as one person and two rows it did not link show as two. A row with no link is its own
 * person.
 */
export const groupByResolutionTarget = (
  matched: readonly RelatedEntity[],
  targets: readonly RelatedEntity[]
): UserWithEmail[] => {
  const targetsById = new Map(targets.map((row) => [row.entityId, row]));
  const groups = new Map<string, { target: RelatedEntity; matchedIds: string[] }>();
  matched.forEach((row) => {
    const targetId = row.resolvedTo[0] ?? row.entityId;
    const target = targetId === row.entityId ? row : targetsById.get(targetId) ?? row;
    const group = groups.get(target.entityId) ?? { target, matchedIds: [] };
    group.matchedIds.push(row.entityId);
    groups.set(target.entityId, group);
  });
  return Array.from(groups.values());
};

/**
 * The people whose user rows carry an email, read once when the flyout opens. It is a lookup to show
 * and to navigate from: it writes nothing, and nothing else reads it. The store's link between an
 * account and a person is the only thing that decides who an agent belongs to.
 */
export const useUsersWithEmail = (email: string | undefined, enabled: boolean) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.context, 'users_with_email', spaceId, email],
    enabled: !!spaceId && !!email && enabled,
    staleTime: 0,
    queryFn: async ({ signal }): Promise<UserWithEmail[]> => {
      const space = spaceId ?? 'default';
      const matched = (
        await esqlRecords(
          data.search,
          buildUsersWithEmailQuery(space, email ?? ''),
          'users_with_email',
          signal
        )
      )
        .map(toRelatedEntity)
        .filter(isDefined);
      const targetIds = Array.from(
        new Set(matched.flatMap((row) => row.resolvedTo.slice(0, 1)))
      ).filter((id) => !matched.some((row) => row.entityId === id));
      const targets = targetIds.length
        ? (
            await esqlRecords(
              data.search,
              buildEntitiesByIdQuery(space, targetIds),
              'targets',
              signal
            )
          )
            .map(toRelatedEntity)
            .filter(isDefined)
        : [];
      return groupByResolutionTarget(matched, targets);
    },
  });
};
