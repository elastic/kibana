/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IngestPipeline,
  IngestProcessorContainer,
  IngestPutPipelineRequest,
} from '@elastic/elasticsearch/lib/api/types';
import { isEqual } from 'lodash';
import {
  getLegacySliRounding,
  getSLIIndexNamePrefix,
  SLI_ROUTING_PIPELINE_NAME,
  SLI_ROUTING_PIPELINE_VERSION,
} from '../../../common/constants';
import type { RoundingSchedule } from '../../services/sli_rounding_schedule/rounding_schedule';

const TIMESTAMP_FORMATS = ['UNIX_MS', 'ISO8601', "yyyy-MM-dd'T'HH:mm:ss.SSSXX"];

// Picks the rounding of the last segment starting at or before the document @timestamp; `legacy` is the
// rounding passed by the per-SLO pipeline. Reads the timestamp normalized by the date processor.
const ROUTING_SCRIPT =
  'long ms = ZonedDateTime.parse(ctx._slo_routing.timestamp).toInstant().toEpochMilli(); ' +
  'String rounding = null; ' +
  'for (def segment : params.segments) { ' +
  'if (segment.from == null || ms >= segment.from) { rounding = segment.rounding; } ' +
  '} ' +
  "ctx._slo_routing.rounding = rounding == 'legacy' ? ctx._slo_routing.legacy_rounding : rounding;";

/** Returns the processors a per-SLO SLI pipeline of a resources version runs to route its documents. */
export const getSLIRoutingProcessors = (version: number): IngestProcessorContainer[] => [
  {
    set: {
      description: 'Dated SLI index prefix of the SLO resources version',
      field: '_slo_routing.prefix',
      value: getSLIIndexNamePrefix(version),
    },
  },
  {
    set: {
      description: 'Rounding of the SLO resources version before the rounding schedule',
      field: '_slo_routing.legacy_rounding',
      value: getLegacySliRounding(version),
    },
  },
  {
    pipeline: {
      description: 'Route to the dated SLI index',
      name: SLI_ROUTING_PIPELINE_NAME,
    },
  },
];

/** Returns the shared routing pipeline rendered from the rounding schedule. */
export const getSLIRoutingPipelineTemplate = (
  schedule: RoundingSchedule
): IngestPutPipelineRequest => ({
  id: SLI_ROUTING_PIPELINE_NAME,
  description: 'Routes SLO rollup documents to dated SLI indices',
  processors: [
    {
      date: {
        description: 'Normalize the timestamp for the rounding schedule',
        field: '@timestamp',
        target_field: '_slo_routing.timestamp',
        formats: TIMESTAMP_FORMATS,
        output_format: "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
      },
    },
    {
      script: {
        description: 'Pick the rounding of the document timestamp',
        lang: 'painless',
        params: {
          segments: schedule.map(({ from, rounding }) => ({
            from: from === null ? null : Date.parse(from),
            rounding,
          })),
        },
        source: ROUTING_SCRIPT,
      },
    },
    {
      date_index_name: {
        field: '@timestamp',
        index_name_prefix: '{{{_slo_routing.prefix}}}',
        date_rounding: '{{{_slo_routing.rounding}}}',
        date_formats: TIMESTAMP_FORMATS,
      },
    },
    {
      remove: {
        field: '_slo_routing',
        ignore_missing: true,
      },
    },
  ],
  _meta: {
    description: 'Routes SLO rollup documents to dated SLI indices',
    routing_version: SLI_ROUTING_PIPELINE_VERSION,
    managed: true,
    managed_by: 'observability',
  },
});

/** Tells whether an installed routing pipeline is the one rendered from the schedule. */
export const isSLIRoutingPipelineCurrent = (
  { processors, _meta: meta }: IngestPipeline,
  schedule: RoundingSchedule
): boolean => {
  const expected = getSLIRoutingPipelineTemplate(schedule);
  return isEqual(processors, expected.processors) && isEqual(meta, expected._meta);
};
