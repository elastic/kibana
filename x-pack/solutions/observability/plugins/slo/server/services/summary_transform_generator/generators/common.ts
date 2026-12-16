/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsAggregationContainer,
  TransformPutTransformRequest,
} from '@elastic/elasticsearch/lib/api/types';
import { ALL_VALUE } from '@kbn/slo-schema';
import {
  getSLOSummaryPipelineId,
  getSLOSummaryTransformId,
  SLI_DESTINATION_INDEX_NAME,
  SLO_RESOURCES_VERSION,
  SUMMARY_DESTINATION_INDEX_NAME,
} from '../../../../common/constants';
import { DurationUnit } from '../../../domain/models';
import type { SLODefinition } from '../../../domain/models/slo';
import { buildBurnRateAgg } from './utils';

export const getGroupBy = (slo: SLODefinition) => {
  const groups = [slo.groupBy].flat().filter((group) => !!group);

  const groupings =
    !groups.includes(ALL_VALUE) && groups.length
      ? groups.reduce((acc, field) => {
          return {
            ...acc,
            [`slo.groupings.${field}`]: {
              terms: {
                field: `slo.groupings.${field}`,
              },
            },
          };
        }, {})
      : {};

  return {
    'slo.id': {
      terms: {
        field: 'slo.id',
      },
    },
    'slo.revision': {
      terms: {
        field: 'slo.revision',
      },
    },
    'slo.instanceId': {
      terms: {
        field: 'slo.instanceId',
      },
    },
    ...groupings,
    // optional fields: only specified for APM indicators. Must include missing_bucket:true
    'service.name': {
      terms: {
        field: 'service.name',
        missing_bucket: true,
      },
    },
    'service.environment': {
      terms: {
        field: 'service.environment',
        missing_bucket: true,
      },
    },
    'transaction.name': {
      terms: {
        field: 'transaction.name',
        missing_bucket: true,
      },
    },
    'transaction.type': {
      terms: {
        field: 'transaction.type',
        missing_bucket: true,
      },
    },
    // optional fields: only specified for Synthetics indicators. Must include missing_bucket:true
    'observer.geo.name': {
      terms: {
        field: 'observer.geo.name',
        missing_bucket: true,
      },
    },
    'observer.name': {
      terms: {
        field: 'observer.name',
        missing_bucket: true,
      },
    },
    'monitor.config_id': {
      terms: {
        field: 'monitor.config_id',
        missing_bucket: true,
      },
    },
    'monitor.name': {
      terms: {
        field: 'monitor.name',
        missing_bucket: true,
      },
    },
  };
};

export const getSummaryRangeLowerBound = (slo: SLODefinition): string => {
  if (slo.timeWindow.type === 'calendarAligned') {
    return slo.timeWindow.duration.unit === DurationUnit.Week ? 'now/w' : 'now/M';
  }

  return `now-${slo.timeWindow.duration.format()}/m`;
};

export const buildSummaryTransform = (
  slo: SLODefinition,
  aggregations: Record<string, AggregationsAggregationContainer>
): TransformPutTransformRequest => {
  return {
    transform_id: getSLOSummaryTransformId(slo.id, slo.revision),
    dest: {
      pipeline: getSLOSummaryPipelineId(slo.id, slo.revision),
      index: SUMMARY_DESTINATION_INDEX_NAME,
    },
    source: {
      index: `${SLI_DESTINATION_INDEX_NAME}*`,
      query: {
        bool: {
          filter: [
            {
              range: {
                '@timestamp': {
                  gte: getSummaryRangeLowerBound(slo),
                  lte: 'now/m',
                },
              },
            },
            {
              term: {
                'slo.id': slo.id,
              },
            },
            {
              term: {
                'slo.revision': slo.revision,
              },
            },
          ],
        },
      },
    },
    pivot: {
      group_by: getGroupBy(slo),
      aggregations: {
        ...aggregations,
        errorBudgetInitial: {
          bucket_script: {
            buckets_path: {},
            script: `1 - ${slo.objective.target}`,
          },
        },
        errorBudgetConsumed: {
          bucket_script: {
            buckets_path: {
              sliValue: 'sliValue',
              errorBudgetInitial: 'errorBudgetInitial',
            },
            script:
              'if (params.sliValue == -1) { return 0 } else { return (1 - params.sliValue) / params.errorBudgetInitial }',
          },
        },
        errorBudgetRemaining: {
          bucket_script: {
            buckets_path: {
              errorBudgetConsumed: 'errorBudgetConsumed',
            },
            script: '1 - params.errorBudgetConsumed',
          },
        },
        latestSliTimestamp: {
          max: {
            field: '@timestamp',
          },
        },
        ...buildBurnRateAgg('fiveMinuteBurnRate', slo),
        ...buildBurnRateAgg('oneHourBurnRate', slo),
        ...buildBurnRateAgg('oneDayBurnRate', slo),
      },
    },
    description: `Summarise the rollup data of SLO: ${slo.name.slice(0, 850)} [id: ${
      slo.id
    }, revision: ${slo.revision}].`,
    frequency: '1m',
    sync: {
      time: {
        field: 'event.ingested',
        delay: '65s',
      },
    },
    settings: {
      deduce_mappings: false,
      unattended: true,
    },
    defer_validation: true,
    _meta: {
      version: SLO_RESOURCES_VERSION,
      managed: true,
      managed_by: 'observability',
      deletion_protected: true,
    },
  };
};
