/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { SLODefinition } from '../../../domain/models';
import { DurationUnit } from '../../../domain/models';
import { buildSummaryTransform } from './common';

export function generateSummaryTransformForTimeslicesAndCalendarAligned(
  slo: SLODefinition
): TransformPutTransformRequest {
  const isWeeklyAligned = slo.timeWindow.duration.unit === DurationUnit.Week;
  const sliceDurationInSeconds = slo.objective.timesliceWindow!.asSeconds();

  return buildSummaryTransform(slo, {
    _totalSlicesInPeriod: {
      bucket_script: {
        buckets_path: {},
        script: {
          source: `
                if (${isWeeklyAligned} == true) {
                  return Math.ceil(7 * 24 * 60 * 60 / ${sliceDurationInSeconds});
                } else {
                  Date d = new Date(); 
                  Instant instant = Instant.ofEpochMilli(d.getTime());
                  LocalDateTime now = LocalDateTime.ofInstant(instant, ZoneOffset.UTC);
                  LocalDateTime startOfMonth = now
                    .withDayOfMonth(1)
                    .withHour(0)
                    .withMinute(0)
                    .withSecond(0);
                  LocalDateTime startOfNextMonth = startOfMonth.plusMonths(1);
                  double sliceDurationInMinutes = ${sliceDurationInSeconds} / 60;
                  
                  return Math.ceil(Duration.between(startOfMonth, startOfNextMonth).toMinutes() / sliceDurationInMinutes);
                }
              `,
        },
      },
    },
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
          totalSlicesInPeriod: '_totalSlicesInPeriod',
        },
        script:
          'if (params.totalEvents == 0) { return -1 } else if (params.goodEvents >= params.totalEvents) { return 1 } else { return 1 - (params.totalEvents - params.goodEvents) / params.totalSlicesInPeriod }',
      },
    },
    statusCode: {
      bucket_script: {
        buckets_path: {
          sliValue: 'sliValue',
          errorBudgetRemaining: 'errorBudgetRemaining',
        },
        script: `if (params.sliValue == -1) { return 0 } else if (params.sliValue >= ${slo.objective.target}) { return 4 } else if (params.errorBudgetRemaining > 0) { return 2 } else { return 1 }`,
      },
    },
  });
}
