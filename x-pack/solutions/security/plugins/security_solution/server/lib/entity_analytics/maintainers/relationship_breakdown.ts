/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RelationshipMaintainerTelemetryCollector } from './types';

interface RelationshipBreakdown {
  breakdown?: Array<{
    name: string;
    count: number;
    links: number;
    linksAdded?: number;
    linksRemoved?: number;
  }>;
}

/** Builds the run summary breakdown: per relationship type, the entities written, the ids written to them and, when known, the ids added and removed. Empty when nothing was written. */
export const toRelationshipBreakdown = ({
  relationshipTypeApplied,
  relationshipTypeLinks,
  relationshipTypeLinkChanges,
}: RelationshipMaintainerTelemetryCollector): RelationshipBreakdown => {
  const applied = Object.entries(relationshipTypeApplied);
  if (applied.length === 0) {
    return {};
  }
  return {
    breakdown: applied.map(([name, count]) => {
      const changes = relationshipTypeLinkChanges[name];
      return {
        name,
        count,
        links: relationshipTypeLinks[name] ?? 0,
        ...(changes ? { linksAdded: changes.added, linksRemoved: changes.removed } : {}),
      };
    }),
  };
};
