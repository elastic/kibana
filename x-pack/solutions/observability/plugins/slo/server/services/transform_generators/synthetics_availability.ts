/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { SyntheticsAvailabilityIndicator } from '@kbn/slo-schema';
import { ALL_VALUE, is, syntheticsAvailabilityIndicatorSchema } from '@kbn/slo-schema';
import { SYNTHETICS_DEFAULT_GROUPINGS, SYNTHETICS_INDEX_PATTERN } from '../../../common/constants';
import type { SLODefinition } from '../../domain/models';
import { InvalidTransformError } from '../../errors';
import { getElasticsearchQueryOrThrow, getFilterRange } from './common';
import type { RollupTransformContext } from './transform_generator';
import {
  TransformGenerator,
  buildCommonGroupBy,
  buildCommonRuntimeMappings,
  buildIsGoodSliceAgg,
  buildRollupTransform,
  getIndicatorDataView,
} from './transform_generator';

export const generateSyntheticsAvailabilityTransform = async (
  slo: SLODefinition,
  ctx: RollupTransformContext
): Promise<TransformPutTransformRequest> => {
  if (!is(syntheticsAvailabilityIndicatorSchema, slo.indicator)) {
    throw new InvalidTransformError(`Cannot handle SLO of indicator type: ${slo.indicator.type}`);
  }

  return buildRollupTransform(slo, ctx, {
    source: await buildSource(slo, slo.indicator, ctx),
    groupBy: buildGroupBy(slo, slo.indicator),
    aggregations: buildAggregations(slo),
    syncFallbackField: ctx.isServerless ? '@timestamp' : 'event.ingested',
  });
};

const buildGroupBy = (slo: SLODefinition, indicator: SyntheticsAvailabilityIndicator) => {
  // These are the group by fields that will be used in `groupings` key
  // in the summary and rollup documents. For Synthetics, we want to use the
  // user-readable `monitor.name` and `observer.geo.name` fields by default,
  // unless otherwise specified by the user.
  const flattenedGroupBy = [slo.groupBy].flat().filter((value) => !!value);
  const groupings =
    flattenedGroupBy.length && !flattenedGroupBy.includes(ALL_VALUE)
      ? slo.groupBy
      : SYNTHETICS_DEFAULT_GROUPINGS;

  const hasTags =
    !indicator.params.tags?.find((param) => param.value === ALL_VALUE) &&
    indicator.params.tags?.length;
  const hasProjects =
    !indicator.params.projects?.find((param) => param.value === ALL_VALUE) &&
    indicator.params.projects?.length;
  const hasMonitorIds =
    !indicator.params.monitorIds?.find((param) => param.value === ALL_VALUE) &&
    indicator.params.monitorIds?.length;
  const includesDefaultGroupings =
    groupings.includes('monitor.name') && groupings.includes('observer.geo.name');
  // These groupBy fields must match the fields from the source query, otherwise
  // the transform will create permutations for each value present in the source.
  // E.g. if environment is not specified in the source query, but we include it in the groupBy,
  // we'll output documents for each environment value
  const extraGroupByFields = {
    /* additional fields needed to hyperlink back to the Synthetics app when
     * grouping by monitor.name and observer.geo.name.
     * `monitor.name` and `observer.geo.name` are the labels, while
     * observer.name and config_id are the values. We need the values
     * to build a URL back to Synthetics */
    ...(includesDefaultGroupings && {
      'observer.name': { terms: { field: 'observer.name' } },
      'observer.geo.name': { terms: { field: 'observer.geo.name' } },
      'monitor.config_id': { terms: { field: 'config_id' } },
      'monitor.name': { terms: { field: 'monitor.name' } },
    }),
    ...(hasMonitorIds && { 'monitor.id': { terms: { field: 'monitor.id' } } }),
    ...(hasTags && {
      tags: { terms: { field: 'tags' } },
    }),
    ...(hasProjects && {
      'monitor.project.id': { terms: { field: 'monitor.project.id' } },
    }),
  };

  return buildCommonGroupBy({ ...slo, groupBy: groupings }, '@timestamp', extraGroupByFields);
};

const buildSource = async (
  slo: SLODefinition,
  indicator: SyntheticsAvailabilityIndicator,
  ctx: RollupTransformContext
) => {
  const dataView = await getIndicatorDataView(ctx.dataViewsService, indicator.params.dataViewId);
  const queryFilter: estypes.QueryDslQueryContainer[] = [
    { term: { 'summary.final_attempt': true } },
    { term: { 'meta.space_id': ctx.spaceId } },
    getFilterRange(slo, '@timestamp', ctx.isServerless),
  ];
  const { monitorIds, tags, projects } = buildParamValues({
    monitorIds: indicator.params.monitorIds || [],
    tags: indicator.params.tags || [],
    projects: indicator.params.projects || [],
  });

  if (!monitorIds.includes(ALL_VALUE) && monitorIds.length) {
    queryFilter.push({
      terms: {
        'monitor.id': monitorIds,
      },
    });
  }

  if (!tags.includes(ALL_VALUE) && tags.length) {
    queryFilter.push({
      terms: {
        tags,
      },
    });
  }

  if (!projects.includes(ALL_VALUE) && projects.length) {
    queryFilter.push({
      terms: {
        'monitor.project.id': projects,
      },
    });
  }

  if (!!indicator.params.filter) {
    queryFilter.push(getElasticsearchQueryOrThrow(indicator.params.filter, dataView));
  }

  return {
    index: SYNTHETICS_INDEX_PATTERN,
    runtime_mappings: buildCommonRuntimeMappings(dataView),
    query: {
      bool: {
        filter: queryFilter,
      },
    },
  };
};

const buildAggregations = (slo: SLODefinition) => {
  return {
    'slo.numerator': {
      filter: {
        term: {
          'monitor.status': 'up',
        },
      },
    },
    'slo.denominator': {
      filter: {
        term: {
          'summary.final_attempt': true,
        },
      },
    },
    ...buildIsGoodSliceAgg(slo, {
      goodEventsPath: 'slo.numerator>_count',
      totalEventsPath: 'slo.denominator>_count',
    }),
  };
};

export const buildParamValues = (
  params: Record<string, Array<{ label: string; value: string }>>
): Record<string, string[]> => {
  return Object.keys(params).reduce((acc, key) => {
    return {
      ...acc,
      [key]: params[key]?.map((p) => p.value),
    };
  }, {});
};

export class SyntheticsAvailabilityTransformGenerator extends TransformGenerator {
  public getTransformParams(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return generateSyntheticsAvailabilityTransform(slo, this.ctx);
  }
}
