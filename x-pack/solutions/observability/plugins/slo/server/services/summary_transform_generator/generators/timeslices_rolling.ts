/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { SLODefinition } from '../../../domain/models';
import { buildSummaryTransform } from './common';

export function generateSummaryTransformForTimeslicesAndRolling(
  slo: SLODefinition
): TransformPutTransformRequest {
  const sliceDurationInSeconds = slo.objective.timesliceWindow!.asSeconds();
  const timeWindowInSeconds = slo.timeWindow.duration.asSeconds();
  const totalSlicesInWindow = Math.ceil(timeWindowInSeconds / sliceDurationInSeconds);

  return buildSummaryTransform(slo, {
    goodEvents: {
      sum: {
        field: 'slo.isGoodSlice',
      },
    },
    totalEvents: {
      value_count: {
        field: 'slo.isGoodSlice',
      },
    },
    sliValue: {
      bucket_script: {
        buckets_path: {
          goodEvents: 'goodEvents',
          totalEvents: 'totalEvents',
        },
        script: `if (params.totalEvents == 0) { return -1 } else if (params.goodEvents >= params.totalEvents) { return 1 } else { return 1 - (params.totalEvents - params.goodEvents) / ${totalSlicesInWindow} }`,
      },
    },
    statusCode: {
      bucket_script: {
        buckets_path: {
          sliValue: 'sliValue',
          errorBudgetRemaining: 'errorBudgetRemaining',
        },
        script: {
          source: `if (params.sliValue == -1) { return 0 } else if (params.sliValue >= ${slo.objective.target}) { return 4 } else if (params.errorBudgetRemaining > 0) { return 2 } else { return 1 }`,
        },
      },
    },
  });
}
