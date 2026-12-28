/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { recursiveRecord } from '../shared/record_types';

/**
 * Component / unit identifiers from streams-spec `defs.schema.yaml`.
 * Lowercase alphanumeric and hyphens, no leading or trailing hyphen.
 */
export const streamsUnitIdentifierSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);

export const streamsSignalSchema = z.enum(['logs', 'metrics', 'traces', 'docs', 'profiles']);

export const streamsSupportedTelemetrySchema = z
  .array(streamsSignalSchema)
  .min(1)
  .max(5)
  .refine((signals) => new Set(signals).size === signals.length, {
    message: 'supported_telemetry must not contain duplicate signals',
  });

/** Route `context` from streams-spec `defs.schema.yaml#/$defs/ottl_routing_context`. */
export const streamsOttlRoutingContextSchema = z.enum([
  'record',
  'resource',
  'log',
  'span',
  'metric',
  'datapoint',
  'profile',
]);

const displayFieldsSchema = {
  name: z.string().max(1024).optional(),
  description: z.string().max(10000).optional(),
};

export const streamsConfigEntrySchema = z.strictObject({
  name: z.string().min(1).max(256),
  value: z.unknown(),
  telemetry: streamsSupportedTelemetrySchema.optional(),
});

const componentFields = {
  ...displayFieldsSchema,
  id: streamsUnitIdentifierSchema,
  type: z.string().min(1).max(256),
  supported_telemetry: streamsSupportedTelemetrySchema,
  config: z.array(streamsConfigEntrySchema).max(500).optional(),
};

const componentBaseSchema = z.strictObject(componentFields);

const sourceSchema = z.strictObject({
  ...componentFields,
  path_template: z.string().max(2048).optional(),
});

export const streamsComponentValidationRequestSchema = lazySchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('source'), component: sourceSchema }),
    z.strictObject({ kind: z.literal('processor'), component: componentBaseSchema }),
    z.strictObject({ kind: z.literal('destination'), component: componentBaseSchema }),
  ])
);

const identifierListSchema = z.array(streamsUnitIdentifierSchema).max(2000);

const pipelineRouteBase = {
  when: z.string().max(10000).optional(),
  processors: identifierListSchema.optional(),
  action: z.enum(['copy', 'move']).optional(),
  context: streamsOttlRoutingContextSchema.optional(),
  telemetry: streamsSupportedTelemetrySchema.optional(),
};

/**
 * Pipeline route from streams-spec `pipeline.schema.yaml#/$defs/route`.
 * `destinations` and `pipelines` are mutually exclusive (`oneOf`).
 */
export const streamsPipelineRouteSchema = z.union([
  z.strictObject({
    ...pipelineRouteBase,
    destinations: identifierListSchema.min(1),
  }),
  z.strictObject({
    ...pipelineRouteBase,
    pipelines: identifierListSchema.min(1),
  }),
]);

const pipelineConfigTelemetry = {
  telemetry: streamsSupportedTelemetrySchema.optional(),
};

/**
 * Closed pipeline config names from streams-spec `pipeline.schema.yaml`.
 */
export const streamsPipelineConfigEntrySchema = z.discriminatedUnion('name', [
  z.strictObject({
    name: z.literal('sources'),
    value: identifierListSchema.min(1),
    ...pipelineConfigTelemetry,
  }),
  z.strictObject({
    name: z.literal('processors'),
    value: identifierListSchema,
    ...pipelineConfigTelemetry,
  }),
  z.strictObject({
    name: z.literal('routes'),
    value: z.array(streamsPipelineRouteSchema).min(1).max(2000),
    ...pipelineConfigTelemetry,
  }),
  z.strictObject({
    name: z.literal('destinations'),
    value: identifierListSchema.min(1),
    ...pipelineConfigTelemetry,
  }),
]);

export const streamsPipelineSchema = z
  .strictObject({
    ...displayFieldsSchema,
    id: streamsUnitIdentifierSchema,
    supported_telemetry: streamsSupportedTelemetrySchema,
    config: z.array(streamsPipelineConfigEntrySchema).min(1).max(500),
  })
  .refine(
    (pipeline) => {
      const hasDestinations = pipeline.config.some((entry) => entry.name === 'destinations');
      const hasRoutes = pipeline.config.some((entry) => entry.name === 'routes');
      return !(hasDestinations && hasRoutes);
    },
    { message: 'destinations and routes are mutually exclusive', path: ['config'] }
  );

/**
 * Authored Streams unit document from streams-spec `unit.schema.yaml`.
 * Canvas saves sources, destinations, and pipelines incrementally, so this
 * schema does not require `minItems: 1`. The unit HTTP routes do not parse
 * requests with this schema. The config-distributor validates authored
 * documents (`transpiler.Compile()`).
 */
export const streamsUnitSchema = z.strictObject({
  sources: z.array(sourceSchema).max(2000).default([]),
  processors: z.array(componentBaseSchema).max(2000).optional(),
  destinations: z.array(componentBaseSchema).max(2000).default([]),
  pipelines: z.array(streamsPipelineSchema).max(2000).default([]),
});

export const streamsUnitUiMetadataSchema = recursiveRecord.default({});

/**
 * Named plaintext credentials for a unit. Each key is a credential name that a
 * config value references as `{ credential: <name> }`; values are never stored
 * in `unit`. Kibana encrypts this map at rest (ESO) and seals each value under
 * the project wrap key for the distributor `credentials[]` sidecar.
 */
export const streamsUnitSecretsSchema = z
  .record(streamsUnitIdentifierSchema, z.string().max(16384))
  .refine((secrets) => Object.keys(secrets).length <= 500, {
    message: 'At most 500 unit secrets are allowed',
  });

/** Content revision of an authored unit: the lowercase hex SHA-256 the unit routes return. */
export const streamsUnitRevisionSchema = lazySchema(() =>
  z
    .string()
    .max(64)
    .regex(/^[0-9a-f]{64}$/)
);

export const streamsUnitResponseSchema = z.object({
  unit: streamsUnitSchema,
  ui_metadata: streamsUnitUiMetadataSchema,
});

export const streamsUnitUpsertRequestSchema = lazySchema(() =>
  z.object({
    unit: streamsUnitSchema,
    ui_metadata: streamsUnitUiMetadataSchema,
    // Omitted on PUT means keep the stored secrets. Provided keys merge with the
    // stored keys (the UI only sends newly entered values; GET does not return them).
    // Every provided key must be referenced as `{ credential: <key> }` (400 otherwise),
    // and every reference needs a provided or stored secret (400 otherwise).
    // Stored secrets no config value references any more are dropped.
    secrets: streamsUnitSecretsSchema.optional(),
    // Omitted means an unconditional save. null expects no stored unit. A stored unit with
    // another revision gets a 409 with the `unit_changed` code.
    expected_revision: streamsUnitRevisionSchema.nullable().optional(),
  })
);

/**
 * The most components one stats request can name. The UI shows at most 50 rows of a kind at
 * a time, and a zoomed out map fits about 30, so 100 covers a table page twice over.
 */
export const MAX_STREAMS_UNIT_STATS_COMPONENTS = 100;

/**
 * Stats request. A component ref is a discriminated union on `kind`. Adding a kind is
 * adding a member.
 */
export const streamsUnitStatsComponentRefSchema = lazySchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('destination'),
      id: streamsUnitIdentifierSchema,
      /**
       * Parts of the result that cost an extra query, so they are only sent when asked for.
       * `delivery_series` adds `events.delivery.series`.
       */
      include: z.strictObject({ delivery_series: z.boolean().optional() }).optional(),
    }),
    z.strictObject({ kind: z.literal('processor'), id: streamsUnitIdentifierSchema }),
    z.strictObject({
      kind: z.literal('source'),
      id: streamsUnitIdentifierSchema,
      /** `requests_series` adds `requests.series`, which costs an extra query. */
      include: z.strictObject({ requests_series: z.boolean().optional() }).optional(),
    }),
  ])
);

export const streamsUnitStatsFilterSchema = lazySchema(() =>
  z.strictObject({
    /**
     * Omit to read every config hash in the window, with no hash filter. The distributor
     * generates a 64-character lowercase SHA-256 hex and only requires a non-empty value,
     * so the 128 cap is headroom, not a format check. Sources ignore it: their metrics come
     * from the ingest collector, which has no config hash.
     */
    config_hash: z.string().min(1).max(128).optional(),
    /**
     * Absolute range, ISO 8601. Both fields are required when present. It applies to every
     * component. A processor instance is a route position, so a range that spans a change of routes
     * can mix routes: keep it short for processors.
     */
    time_range: z
      .strictObject({ start: z.iso.datetime(), end: z.iso.datetime() })
      .refine(({ start, end }) => Date.parse(start) < Date.parse(end), {
        message: 'time_range.start must be before time_range.end',
      })
      .optional(),
  })
);

export const streamsUnitStatsRequestSchema = lazySchema(() =>
  z.strictObject({
    filter: streamsUnitStatsFilterSchema.optional(),
    /**
     * Lists the unit components to receive stats on, destinations, processors and sources together,
     * with no duplicates.
     * - Omitted: every destination, processor and source in the unit. This fails with a 400 when the
     *   unit has more than `MAX_STREAMS_UNIT_STATS_COMPONENTS` of them, so name the components instead.
     * - An empty array: no components.
     * - A list: only those components, and nothing from the rest of the unit.
     */
    components: z
      .array(streamsUnitStatsComponentRefSchema)
      .max(MAX_STREAMS_UNIT_STATS_COMPONENTS)
      .refine((refs) => new Set(refs.map(({ kind, id }) => `${kind}:${id}`)).size === refs.length, {
        message: 'components must not contain duplicates',
      })
      .optional(),
  })
);

/**
 * Why the stats of a component could not be read. The other fields of the component can still hold
 * real values, because an error can cover only a part of them, for example the failure rates of a
 * destination. A value that could not be read is no data: `null`.
 */
export const streamsUnitStatsErrorSchema = z.object({
  code: z.string(),
  reason: z.string(),
});

/** `value: null` means no data. `unit` is always set: a UCUM string, for example `s` or `{item}`. */
const statsValueSchema = z.object({ value: z.number().nullable(), unit: z.string() });
/** A rate is always per unit of time. `time_unit` is always set: the UCUM time unit, for example `s`. */
const statsRateSchema = statsValueSchema.extend({ time_unit: z.string() });

/**
 * What share of the destination's attempts failed, in percent (`unit` is `%`, 100 is all of them).
 * `value` is null when there is no data, or no attempt to take a share of. The attempts are counted
 * in the unit of the rate beside it, so an S3 percentage is of upload attempts, not of items.
 */
const statsPercentageSchema = statsValueSchema;

/**
 * One cause of failures: the reason the destination gave (its own error type) on the collection
 * that it wrote to (an Elasticsearch data stream or index). Either can be null, when the
 * destination did not report it: a failure of a whole request has no collection. `percentage` is
 * the share of all the destination's attempts that failed for this cause, not the share of its
 * class.
 */
const statsFailureBreakdownEntrySchema = lazySchema(() =>
  z.object({
    collection: z.string().nullable(),
    reason: z.string().nullable(),
    rate: statsRateSchema,
    percentage: statsPercentageSchema,
  })
);

/**
 * What failed for one class of reason, per second, counted in the unit of its `rate` (items for
 * Elasticsearch, upload attempts for S3). `rate` is the whole class, and
 * `percentage` is the share of all the destination's attempts that it is. `breakdown` splits it by
 * cause, highest rate first and limited to the highest ones. It leaves out a cause with neither a
 * collection nor a reason, so it can cover less than `rate`, and it is missing when it has no
 * entries.
 */
const statsFailureRateSchema = lazySchema(() =>
  z.object({
    rate: statsRateSchema,
    percentage: statsPercentageSchema,
    breakdown: z.array(statsFailureBreakdownEntrySchema).optional(),
  })
);

export const streamsUnitStatsSeriesSchema = z.object({
  bucket_ms: z.number(),
  points: z.array(z.object({ start: z.string(), value: z.number() })),
});

/**
 * What was attempted and what failed in each bucket of the window, as counts in `unit` (items for
 * Elasticsearch, upload attempts for S3), for a chart of delivery. `failed` includes the other two
 * counts, and `total` includes `failed`, so `authentication + authorization <= failed <= total`.
 * A bucket with no attempts has no point.
 */
export const streamsUnitStatsDeliverySeriesSchema = lazySchema(() =>
  z.object({
    bucket_ms: z.number(),
    unit: z.string(),
    points: z.array(
      z.object({
        start: z.string(),
        total: z.number(),
        failed: z.number(),
        authentication: z.number(),
        authorization: z.number(),
      })
    ),
  })
);

const statsSourceFailureClassSchema = lazySchema(() =>
  z.object({
    rate: statsRateSchema,
    percentage: statsPercentageSchema,
  })
);

const statsSourceFailureStatusSchema = lazySchema(() =>
  z.object({
    status_code: z.number().int(),
    rate: statsRateSchema,
    percentage: statsPercentageSchema,
  })
);

/** Request counts per bucket. A bucket with no requests has no point. */
export const streamsUnitStatsSourceRequestSeriesSchema = lazySchema(() =>
  z.object({
    bucket_ms: z.number(),
    unit: z.string(),
    points: z.array(
      z.object({
        start: z.string(),
        total: z.number(),
        failed: z.number(),
        authentication: z.number(),
        authorization: z.number(),
        throttled: z.number(),
      })
    ),
  })
);

export const streamsUnitStatsDestinationResultSchema = lazySchema(() =>
  z.object({
    error: streamsUnitStatsErrorSchema.optional(),
    latency: z.object({ average: statsValueSchema }),
    events: z.object({
      incoming: z.object({
        total: statsValueSchema,
        rate: statsRateSchema,
        series: streamsUnitStatsSeriesSchema,
      }),
      /**
       * What failed in this destination. For Elasticsearch it is items, per second: every outcome
       * other than "success". The destination is the last hop, so each of them is its own failure.
       * `authentication` (HTTP 401) and `authorization` (HTTP 403) are parts of it, picked by
       * status code, not by outcome. `percentage` is the share of the incoming items that failed.
       *
       * A destination type that reports its failures another way says so in the `unit` of the rates,
       * and the percentages are of the same thing. S3 reports upload attempts (`{request}`), because
       * it counts a failed item only after its retries, so the items would show the failure late or
       * never. Do not add or compare a rate of requests to a rate of items.
       */
      failed: z.object({
        rate: statsRateSchema,
        percentage: statsPercentageSchema,
        authentication: statsFailureRateSchema,
        authorization: statsFailureRateSchema,
      }),
      /**
       * Present only when the request asks for it, and then with no points when nothing was found.
       * A destination type that has no way to report one leaves it out, and so does a destination
       * whose series could not be read, which has an `error`. It covers `meta.window`.
       */
      delivery: z.object({ series: streamsUnitStatsDeliverySeriesSchema }).optional(),
    }),
  })
);

export const streamsUnitStatsProcessorInstanceSchema = z.object({
  pipeline_id: z.string(),
  /** The position of the route in the pipeline, null for the processors of the pipeline itself. */
  route_index: z.number().int().nonnegative().nullable(),
  processing_duration: z.object({ average: statsValueSchema }),
  events: z.object({
    incoming: z.object({
      rate: statsRateSchema,
    }),
    /**
     * Items that failed in this processor, per second: outcome "failure". Items a downstream
     * component refused are not counted, they belong to that component. null until
     * opentelemetry-collector-contrib#52158 is fixed.
     */
    failed: z.object({ rate: statsRateSchema }),
  }),
});

export const streamsUnitStatsProcessorResultSchema = z.object({
  error: streamsUnitStatsErrorSchema.optional(),
  /**
   * Where the processor ran in the window, one entry per pipeline and route. Empty when it has no
   * data. A route is identified by its position as the telemetry reports it, so when routes are
   * added, removed or reordered a position can mean a different route in an older part of the
   * window: an instance is only reliable within one unit version.
   */
  instances: z.array(streamsUnitStatsProcessorInstanceSchema),
});

export const streamsUnitStatsSourceResultSchema = lazySchema(() =>
  z.object({
    error: streamsUnitStatsErrorSchema.optional(),
    events: z.object({
      /**
       * Items the source accepted, per second: outcome "success". `value` is null when the source
       * reported nothing in the window, and 0 when it reported only refused or failed items.
       */
      accepted: z.object({ rate: statsRateSchema }),
    }),
    /**
     * Completed requests per second. `authentication` (401), `authorization` (403) and `throttled`
     * (429) are parts of `failed`, and `breakdown` lists the top failed statuses.
     */
    requests: z
      .object({
        rate: statsRateSchema,
        failed: z.object({
          rate: statsRateSchema,
          percentage: statsPercentageSchema,
          authentication: statsSourceFailureClassSchema,
          authorization: statsSourceFailureClassSchema,
          throttled: statsSourceFailureClassSchema,
          breakdown: z.array(statsSourceFailureStatusSchema).optional(),
        }),
        /** Only when asked for. Covers `meta.window`. */
        series: streamsUnitStatsSourceRequestSeriesSchema.optional(),
      })
      .optional(),
  })
);

export const streamsUnitStatsMetaSchema = lazySchema(() =>
  z.object({
    window: z.object({ start: z.string(), end: z.string() }),
    /**
     * Config hash that the server filtered on. Absent when the request had no `config_hash`. It
     * applies to destinations and processors, not to sources.
     */
    config_hash: z.string().optional(),
  })
);

export const streamsUnitStatsResponseSchema = lazySchema(() =>
  z.object({
    components: z.object({
      /** Component references by their IDs. */
      destinations: z.record(z.string(), streamsUnitStatsDestinationResultSchema),
      processors: z.record(z.string(), streamsUnitStatsProcessorResultSchema),
      sources: z.record(z.string(), streamsUnitStatsSourceResultSchema),
    }),
    meta: streamsUnitStatsMetaSchema,
  })
);

/**
 * Whether a unit is up, from the heartbeat its collector reports. It is read relative to now, so it
 * does not depend on a time range or a config hash.
 * - `up`: the newest heartbeat is recent.
 * - `down`: the unit is not new and its newest heartbeat is too old, and `last_seen` is that
 *   heartbeat. It is also `down` with a null `last_seen` when the unit was first published within
 *   the lookback and never sent a heartbeat.
 * - `no_heartbeat`: not `down`. The unit may be new and still coming up, or may have been silent
 *   longer than the lookback, or may never have been published.
 */
export const streamsUnitHealthResponseSchema = lazySchema(() =>
  z.object({
    liveness: z.object({
      state: z.enum(['up', 'down', 'no_heartbeat']),
      /** `@timestamp` of the newest heartbeat within the lookback. Null when there is none. */
      last_seen: z.string().nullable(),
    }),
  })
);

export const collectUnitComponentIds = (unit: StreamsUnit.Configuration): string[] => {
  const components: ReadonlyArray<{ id?: unknown }> = [
    ...(Array.isArray(unit.sources) ? unit.sources : []),
    ...(Array.isArray(unit.processors) ? unit.processors : []),
    ...(Array.isArray(unit.destinations) ? unit.destinations : []),
    ...(Array.isArray(unit.pipelines) ? unit.pipelines : []),
  ];

  return components.flatMap((component) =>
    typeof component?.id === 'string' ? [component.id] : []
  );
};

export const findDuplicateUnitComponentIds = (unit: StreamsUnit.Configuration): string[] => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const id of collectUnitComponentIds(unit)) {
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }

  return [...duplicates];
};

/* eslint-disable @typescript-eslint/no-namespace */
export namespace StreamsUnit {
  export type Identifier = z.infer<typeof streamsUnitIdentifierSchema>;
  export type Configuration = z.infer<typeof streamsUnitSchema>;
  export type Pipeline = z.infer<typeof streamsPipelineSchema>;
  export type PipelineConfigEntry = z.infer<typeof streamsPipelineConfigEntrySchema>;
  export type PipelineRoute = z.infer<typeof streamsPipelineRouteSchema>;
  export type UiMetadata = z.infer<typeof streamsUnitUiMetadataSchema>;
  export type Secrets = z.infer<typeof streamsUnitSecretsSchema>;
  /** A stored unit's revision, or `null` when no unit is stored. */
  export type Revision = string | null;
  export type GetResponse = z.infer<typeof streamsUnitResponseSchema>;
  export type UpsertRequest = z.infer<typeof streamsUnitUpsertRequestSchema>;
  export type StatsRequest = z.infer<typeof streamsUnitStatsRequestSchema>;
  export type StatsComponentRef = z.infer<typeof streamsUnitStatsComponentRefSchema>;
  export type StatsError = z.infer<typeof streamsUnitStatsErrorSchema>;
  export type StatsSeries = z.infer<typeof streamsUnitStatsSeriesSchema>;
  export type StatsDeliverySeries = z.infer<typeof streamsUnitStatsDeliverySeriesSchema>;
  export type StatsDestinationResult = z.infer<typeof streamsUnitStatsDestinationResultSchema>;
  export type StatsProcessorInstance = z.infer<typeof streamsUnitStatsProcessorInstanceSchema>;
  export type StatsProcessorResult = z.infer<typeof streamsUnitStatsProcessorResultSchema>;
  export type StatsSourceResult = z.infer<typeof streamsUnitStatsSourceResultSchema>;
  export type StatsSourceRequests = NonNullable<StatsSourceResult['requests']>;
  export type StatsSourceRequestSeries = z.infer<typeof streamsUnitStatsSourceRequestSeriesSchema>;
  export type StatsMeta = z.infer<typeof streamsUnitStatsMetaSchema>;
  export type StatsResponse = z.infer<typeof streamsUnitStatsResponseSchema>;
  export type HealthResponse = z.infer<typeof streamsUnitHealthResponseSchema>;
  export type LivenessState = HealthResponse['liveness']['state'];
  export type ComponentValidationRequest = z.infer<typeof streamsComponentValidationRequestSchema>;
  export interface ConfigurationSavedObjectAttributes {
    unit_id: Identifier;
    unit: Configuration;
    secrets: Secrets;
  }
  export interface UiMetadataSavedObjectAttributes {
    metadata: UiMetadata;
  }
  export type DiagnosticSeverity = 'error' | 'warning' | 'info';
  export type DiagnosticDetail =
    | null
    | boolean
    | number
    | string
    | DiagnosticDetail[]
    | { [key: string]: DiagnosticDetail };
  /**
   * A config-distributor finding, from `POST /v1/units/validate`, a rejected publish, or
   * `POST /v1/components/validate`.
   */
  export interface Diagnostic {
    severity: DiagnosticSeverity;
    code: string;
    message: string;
    path?: string;
    line?: number;
    details?: Record<string, DiagnosticDetail>;
  }
  export type RemoteDestinationUnverifiedReason = 'unexpected_status' | 'timeout' | 'unreachable';
  /** A new or changed remote Elasticsearch destination the save check could not reach or read. */
  export interface RemoteDestinationUnverified {
    destination_id: string;
    host: string;
    reason: RemoteDestinationUnverifiedReason;
    status?: number;
  }
  /** `POST /internal/streams/unit/{id}/_validate`: the checks of a unit save, without the write. */
  export interface ValidateResponse {
    valid: boolean;
    diagnostics: Diagnostic[];
    remote_destinations_unverified?: RemoteDestinationUnverified[];
    /** Set, with `current_revision`, when the stored unit is not the expected one. */
    unit_changed?: true;
    current_revision?: Revision;
  }
}
