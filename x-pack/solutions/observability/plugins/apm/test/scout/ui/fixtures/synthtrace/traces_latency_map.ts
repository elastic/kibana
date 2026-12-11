/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApmFields, SynthtraceGenerator } from '@kbn/synthtrace-client';
import { apm, timerange } from '@kbn/synthtrace-client';
import {
  LATENCY_MAP_DROPPED_LABEL,
  LATENCY_MAP_FAST_GROUP,
  LATENCY_MAP_FAST_RATE,
  LATENCY_MAP_SERVICE,
  LATENCY_MAP_SLOW_GROUP,
  PRODUCTION_ENVIRONMENT,
} from '../constants';

/**
 * Two trace groups far apart on the latency map: many fast traces that succeed, at the
 * bottom of the map, and a few slow ones that fail, at its top. Nine fast traces in ten are
 * labelled as dropped, for a suite to delete their events the way tail-based sampling
 * would, while the metrics keep counting them.
 */
export function tracesLatencyMap({
  from,
  to,
}: {
  from: number;
  to: number;
}): SynthtraceGenerator<ApmFields> {
  const service = apm
    .service({ name: LATENCY_MAP_SERVICE, environment: PRODUCTION_ENVIRONMENT, agentName: 'go' })
    .instance('latency-map-1');

  // Up to the last minute before the end: every minute of the range has the same traces.
  return timerange(from, to - 1)
    .interval('1m')
    .rate(1)
    .generator((timestamp) => [
      ...Array.from({ length: LATENCY_MAP_FAST_RATE }, (_, index) =>
        service
          .transaction({ transactionName: LATENCY_MAP_FAST_GROUP })
          .defaults({ 'labels.name': index % 10 === 0 ? 'kept' : LATENCY_MAP_DROPPED_LABEL })
          .timestamp(timestamp)
          .duration(100)
          .success()
      ),
      ...Array.from({ length: 2 }, () =>
        service
          .transaction({ transactionName: LATENCY_MAP_SLOW_GROUP })
          .timestamp(timestamp)
          .duration(5000)
          .failure()
      ),
    ]);
}
