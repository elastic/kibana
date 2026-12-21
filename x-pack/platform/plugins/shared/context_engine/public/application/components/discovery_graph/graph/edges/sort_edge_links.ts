/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GroupId } from '../levels';
import { GROUPS } from '../levels';
import type { DiscoveryEdgeLink } from '../../types';

const groupSortIndex = (groupId: GroupId): number =>
  GROUPS.findIndex((group) => group.id === groupId);

export const sortEdgeLinks = (links: readonly DiscoveryEdgeLink[]): DiscoveryEdgeLink[] =>
  [...links].sort((left, right) => {
    const byGroup = groupSortIndex(left.groupId) - groupSortIndex(right.groupId);
    if (byGroup !== 0) {
      return byGroup;
    }
    const byType = left.typeLabel.localeCompare(right.typeLabel);
    if (byType !== 0) {
      return byType;
    }
    return left.label.localeCompare(right.label);
  });
