/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingStrategy, ServiceMapGroup } from '@kbn/apm-types';
import type { ServiceGroupingSavedGroup } from '../get_service_grouping_attributes';
import { NO_SAVED_GROUP_ID } from './constants';
import { assignGroups, compareNames } from './utils';

/**
 * A group for every service, by the saved service groups it matches. Groups are told apart by the
 * saved group's id, so two groups with the same name stay apart and a renamed group keeps its id.
 * Services no saved group matches share one group. Like grouping by an attribute, there are no
 * shared or not connected groups: the user saved the groups, so a service called by everyone still
 * sits in its saved group.
 *
 * A service matching several saved groups goes to the smallest, the most specific: the one
 * matching the fewest of `services`. Ties go to the first name in code-unit order, then the first
 * id, so the grouping doesn't depend on the order the groups are listed in.
 *
 * `assignment[i]` is the index in `groups` of `services[i]`, and groups are listed in the order
 * their first service appears. Whether the grouping reads well, `passes`, is for the caller to add.
 */
export function groupServicesBySavedGroups({
  services,
  savedGroupsOf,
}: {
  services: readonly string[];
  savedGroupsOf: (service: string) => readonly ServiceGroupingSavedGroup[] | undefined;
}): Omit<ServiceGroupingStrategy, 'passes'> {
  const sizeById = new Map<string, number>();
  for (const service of services) {
    for (const { id } of savedGroupsOf(service) ?? []) {
      sizeById.set(id, (sizeById.get(id) ?? 0) + 1);
    }
  }

  const isSmaller = (a: ServiceGroupingSavedGroup, b: ServiceGroupingSavedGroup): boolean =>
    ((sizeById.get(a.id) ?? 0) - (sizeById.get(b.id) ?? 0) ||
      compareNames(a.name, b.name) ||
      compareNames(a.id, b.id)) < 0;

  const { groups, assignment } = assignGroups({
    services,
    groupOf: (service): ServiceMapGroup => {
      const smallest = (savedGroupsOf(service) ?? []).reduce<ServiceGroupingSavedGroup | undefined>(
        (current, group) => (!current || isSmaller(group, current) ? group : current),
        undefined
      );
      return smallest
        ? { id: `savedGroups:${smallest.id}`, kind: 'savedGroup', name: smallest.name }
        : { id: NO_SAVED_GROUP_ID, kind: 'noSavedGroup' };
    },
  });

  return { source: 'savedGroups', groups, assignment };
}
