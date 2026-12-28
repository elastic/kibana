/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsAggregationContainer,
  MappingRuntimeFields,
  TransformPivot,
  TransformPutTransformRequest,
  TransformSource,
} from '@elastic/elasticsearch/lib/api/types';
import type { DataView, DataViewsService } from '@kbn/data-views-plugin/common';
import { ALL_VALUE } from '@kbn/slo-schema';
import {
  SLI_DESTINATION_INDEX_NAME,
  getSLOPipelineId,
  getSLOTransformId,
} from '../../../common/constants';
import type { TransformSettings } from '../../assets/transform_templates/slo_transform_template';
import { getSLOTransformTemplate } from '../../assets/transform_templates/slo_transform_template';
import type { SLODefinition } from '../../domain/models';
import { getSloProjectRouting } from '../utils';
import { getTimesliceTargetComparator } from './common';

export interface RollupTransformContext {
  spaceId: string;
  dataViewsService: DataViewsService;
  isServerless: boolean;
  isCpsAvailable: boolean;
}

export const buildCommonRuntimeMappings = (dataView?: DataView): MappingRuntimeFields => {
  return dataView?.getRuntimeMappings?.() ?? {};
};

export const buildCommonGroupBy = (
  slo: SLODefinition,
  sourceIndexTimestampField: string | undefined = '@timestamp',
  extraGroupByFields = {}
) => {
  let fixedInterval = '1m';
  if (slo.budgetingMethod === 'timeslices') {
    fixedInterval = slo.objective.timesliceWindow!.format();
  }

  const groups = [slo.groupBy].flat().filter((group) => !!group);

  const groupings =
    !groups.includes(ALL_VALUE) && groups.length
      ? groups.reduce((acc, field) => {
          return {
            ...acc,
            [`slo.groupings.${field}`]: {
              terms: {
                field,
              },
            },
          };
        }, {})
      : {};

  return {
    ...groupings,
    ...extraGroupByFields,
    // @timestamp field defined in the destination index
    '@timestamp': {
      date_histogram: {
        field: sourceIndexTimestampField, // timestamp field defined in the source index
        fixed_interval: fixedInterval,
      },
    },
  };
};

export const getIndicatorDataView = async (
  dataViewsService: DataViewsService,
  dataViewId?: string
): Promise<DataView | undefined> => {
  let dataView: DataView | undefined;
  if (dataViewId) {
    try {
      dataView = await dataViewsService.get(dataViewId);
    } catch (e) {
      // If the data view is not found, we will continue without it
    }
  }
  return dataView;
};

export const buildSettings = (
  slo: SLODefinition,
  sourceIndexTimestampField: string | undefined = '@timestamp'
): TransformSettings => {
  return {
    frequency: slo.settings.frequency.format(),
    sync_delay: slo.settings.syncDelay.format(),
    // 8.17: use settings.syncField if truthy or default to sourceIndexTimestampField which is the indicator timestampField
    sync_field: !!slo.settings.syncField ? slo.settings.syncField : sourceIndexTimestampField,
  };
};

export const buildIsGoodSliceAgg = (
  slo: SLODefinition,
  { goodEventsPath, totalEventsPath }: { goodEventsPath: string; totalEventsPath: string }
): Record<string, AggregationsAggregationContainer> => {
  if (slo.budgetingMethod !== 'timeslices') {
    return {};
  }

  return {
    'slo.isGoodSlice': {
      bucket_script: {
        buckets_path: {
          goodEvents: goodEventsPath,
          totalEvents: totalEventsPath,
        },
        script: `if (params.totalEvents == 0) { return 1 } else { return params.goodEvents / params.totalEvents ${getTimesliceTargetComparator(
          slo.objective.timesliceTarget!
        )} ${slo.objective.timesliceTarget} ? 1 : 0 }`,
      },
    },
  };
};

export const buildRollupTransform = (
  slo: SLODefinition,
  ctx: RollupTransformContext,
  {
    source,
    groupBy,
    aggregations,
    syncFallbackField,
  }: {
    source: TransformSource;
    groupBy: TransformPivot['group_by'];
    aggregations: TransformPivot['aggregations'];
    syncFallbackField: string;
  }
): TransformPutTransformRequest => {
  return getSLOTransformTemplate(
    getSLOTransformId(slo.id, slo.revision),
    `Rolled-up SLI data for SLO: ${slo.name.slice(0, 850)} [id: ${slo.id}, revision: ${
      slo.revision
    }]`,
    source,
    {
      pipeline: getSLOPipelineId(slo.id, slo.revision),
      index: SLI_DESTINATION_INDEX_NAME,
    },
    groupBy,
    aggregations,
    buildSettings(slo, syncFallbackField),
    slo,
    getSloProjectRouting(slo.settings, ctx)
  );
};
