/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiscoveryCircle, DiscoveryFocus, DiscoveryVisibility } from './discovery_types';

export const getFocusCircleId = (focus: DiscoveryFocus): string | undefined => {
  if (focus.level === 'root') {
    return undefined;
  }
  if (focus.level === 'group') {
    return `group:${focus.group}`;
  }
  return `type:${focus.type}`;
};

export const getCircleVisibility = (
  circle: DiscoveryCircle,
  focus: DiscoveryFocus
): DiscoveryVisibility => {
  const { kind, id, parentId } = circle;

  if (focus.level === 'root') {
    if (kind === 'group') {
      return 'visible';
    }
    return 'hidden';
  }

  if (focus.level === 'group') {
    const focusedGroupId = `group:${focus.group}`;
    if (kind === 'group') {
      if (id === focusedGroupId) {
        return 'container';
      }
      return 'dimmed';
    }
    if (kind === 'type') {
      if (parentId === focusedGroupId) {
        return 'visible';
      }
      return 'hidden';
    }
    return 'hidden';
  }

  const focusedGroupId = `group:${focus.group}`;
  const focusedTypeId = `type:${focus.type}`;

  if (kind === 'group') {
    if (id === focusedGroupId) {
      return 'container';
    }
    return 'dimmed';
  }

  if (kind === 'type') {
    if (id === focusedTypeId) {
      return 'container';
    }
    if (parentId === focusedGroupId) {
      return 'dimmed';
    }
    return 'hidden';
  }

  return 'visible';
};
