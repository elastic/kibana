/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

const idsOf = (components: unknown): string[] =>
  Array.isArray(components)
    ? components.flatMap((component) =>
        typeof component === 'object' && component !== null && typeof component.id === 'string'
          ? [component.id]
          : []
      )
    : [];

/**
 * The `components` of a stats request that names every component of the unit and asks for every
 * optional part of the result: the delivery series of each destination and the requests series
 * of each source. `record` and the tests send the same request, so the answers compare.
 */
export const componentsWithAllIncludes = (
  unit: Record<string, unknown>
): StreamsUnit.StatsComponentRef[] => [
  ...idsOf(unit.destinations).map((id) => ({
    kind: 'destination' as const,
    id,
    include: { delivery_series: true },
  })),
  ...idsOf(unit.processors).map((id) => ({ kind: 'processor' as const, id })),
  ...idsOf(unit.sources).map((id) => ({
    kind: 'source' as const,
    id,
    include: { requests_series: true },
  })),
];
