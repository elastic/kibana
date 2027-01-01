/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiConnectionEnd } from '../../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../../helpers';
import type { DiscoveryEdge, DiscoveryLayout } from '../../types';

/** Where the graph goes to show a connected KI, or `undefined` when it cannot show it. */
export const getKiConnectionDestination = (
  { id, type, status }: KiConnectionEnd,
  layout: DiscoveryLayout
): DiscoveryEdge['destination'] | undefined => {
  if (type === undefined || status === 'deleted') {
    return undefined;
  }

  const focusId = getNodeId('type', type);
  if (!layout.byId.has(focusId)) {
    return undefined;
  }

  return { focusId, kiNodeId: getNodeId('ki', id) };
};
