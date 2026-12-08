/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getIdentityCompositions } from '@kbn/entity-store/common';
import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import type { QueryEngine } from '../../../common';
import { getDynamicBlock } from './dynamic';
import { InventoryDefinitionError } from './errors';
import { assertSafeIndexPattern } from './esql_syntax';
import { canonicalizeEsqlFilter } from './filters';
import {
  combineSourceFilterWithMetricFilter,
  groupSourceMetricsByFilterForPlans,
} from './metrics/metrics';
import type { QueryPlan, SourceProbe } from './types';
import { MAX_QUERY_PLANS } from './types';

/**
 * Turns the sources of a definition into validated query plans, with `probes[i]` the probe result
 * for source `i`. Each source expands by metric-filter group, then by engine: `TS` when the probe
 * found time-series data, then `FROM` when it found other data, and no plan when it found neither
 * or when every identity composition has a field the probe found unmapped. Attributes ride on every
 * group of the source.
 */
export const planSources = (
  definition: EntityDefinitionWithoutId,
  probes: SourceProbe[]
): QueryPlan[] => {
  const { type, identityField } = definition;
  const { sources } = getDynamicBlock(definition);
  if (probes.length !== sources.length) {
    throw new InventoryDefinitionError(
      `definition "${type}" has ${sources.length} sources but ${probes.length} probes were given`
    );
  }

  // Checked in source order, so the first bad source is the one reported.
  const canonicalSourceFilters = sources.map(({ indexPattern, filter }) => {
    assertSafeIndexPattern(indexPattern);
    return filter === undefined
      ? undefined
      : canonicalizeEsqlFilter(filter, `source ${indexPattern} filter`);
  });

  const compositions = getIdentityCompositions(identityField);
  // A query over a pattern that maps no whole composition can form no identity, so returns no
  // entity; like a pattern with no documents, that is no plan rather than an error.
  const canFormIdentity = ({ unmappedFields }: SourceProbe): boolean => {
    const unmapped = new Set(unmappedFields);
    return compositions.some((fields) => fields.every((field) => !unmapped.has(field)));
  };

  const plans = sources
    .flatMap(({ indexPattern, attributes = [], metrics = [] }, sourceIndex) => {
      const probe = probes[sourceIndex];
      if (!canFormIdentity(probe)) {
        return [];
      }
      const { hasTimeSeries, hasNonTimeSeries } = probe;
      const engines: QueryEngine[] = [
        ...(hasTimeSeries ? (['TS'] as const) : []),
        ...(hasNonTimeSeries ? (['FROM'] as const) : []),
      ];
      const metricFilterGroups = groupSourceMetricsByFilterForPlans(metrics, indexPattern);
      const sourceFilter = canonicalSourceFilters[sourceIndex];
      return metricFilterGroups.flatMap(({ canonicalMetricFilter, metrics: metricsInGroup }) => {
        const planFilter = combineSourceFilterWithMetricFilter(sourceFilter, canonicalMetricFilter);
        return engines.map((engine): Omit<QueryPlan, 'index'> => ({
          sourceIndex,
          indexPattern,
          attributes,
          metrics: metricsInGroup,
          engine,
          ...(planFilter !== undefined ? { filter: planFilter } : {}),
        }));
      });
    })
    .map((plan, index): QueryPlan => ({ index, ...plan }));

  if (plans.length > MAX_QUERY_PLANS) {
    throw new InventoryDefinitionError(
      `definition "${type}" expands to ${plans.length} query plans; at most ${MAX_QUERY_PLANS} are allowed`
    );
  }

  return plans;
};
