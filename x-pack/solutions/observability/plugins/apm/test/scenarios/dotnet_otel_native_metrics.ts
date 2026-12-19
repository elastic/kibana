/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * OTel-native .NET runtime metrics with known-truth rates, so the four static
 * dashboards can be validated arithmetically rather than by eye:
 *
 *   dotnet-edot-net10 / dotnet-edot-netfx   EDOT .NET               delta temporality
 *   dotnet-otel-net10 / dotnet-otel-netfx   OpenTelemetry .NET SDK  cumulative temporality
 *
 * .NET 10 services emit the built-in System.Runtime meter (dotnet.*); .NET
 * Framework services emit what OpenTelemetry.Instrumentation.Runtime and
 * .Process report there (process.runtime.dotnet.* and process.*).
 *
 * Documents carry what each temporality exports:
 *   - delta: the increment since `start_timestamp` (the previous export);
 *   - cumulative: the running total since process start (`start_timestamp`).
 * UpDownCounters (memory, heap sizes, assemblies, timers, threads) stay
 * cumulative even under a delta preference, so for delta services they are
 * separate documents with `temporality: cumulative` and `start_timestamp` at
 * process start, as real EDOT data is.
 *
 * The dashboards chart counters with `TS` + `RATE`, which needs every counter
 * mapped as a TSDB counter and reads the temporality from
 * `index.time_series.temporality_field`. `--scenarioOpts layout=<layout>` picks
 * how the data is stored:
 *   - `managed_otlp` (default): one data stream for both temporalities, every
 *     counter mapped as a counter and the temporality field set, as the managed
 *     OTLP endpoint stores them. All four dashboards render.
 *   - `exporter`: one data stream per temporality, with delta counters mapped as
 *     TSDB gauges, as older backing indices have them. `metrics-*.otel-*` then
 *     resolves the counters to both gauge and counter types and the counter
 *     panels cannot render. Use it only to reproduce that limitation.
 * Pass `temporality=delta` (or `cumulative`) to load one dashboard family on its own.
 *
 * Expected panel readings per instance (the dashboards average across the two
 * instances, so the panels read the same):
 *   CPU                 user 20% + system 5% of one core (.NET Framework shows the 25% total)
 *   GC collections      gen0 6 / gen1 4 / gen2 2 per minute
 *   exceptions          4 per minute; delta services export the counter on every
 *                       other interval only (8 per export), a sparse series
 *                       that still reads 4. "Exceptions by Type" sums the
 *                       instances, so it reads 8
 *   .NET 10 only:
 *   allocation          1 MiB/s
 *   GC pause            2% of wall clock          JIT time    1% of wall clock
 *   JIT methods         20 per minute             work items  600 per minute
 *   lock contentions    30 per minute
 * Gauges are constant: working set 256 MiB and assemblies 120 on both runtimes;
 * .NET 10: GC committed 300 MiB, fragmentation 1 MiB per generation, heap
 * gen0/gen1/gen2/loh/poh 8/4/16/2/1 MiB, timers 5, thread-pool threads 24,
 * queue length 3; .NET Framework: live objects 24 MiB, process threads 30.
 *
 * `gap=true` stops the second instance of each service for 20 minutes from an hour
 * before the end of the range, then restarts it.
 *
 * Re-running replaces the scenario's own data streams (`metrics-dotnet_synth*.otel-default`);
 * nothing else is touched. Remove them with `DELETE _data_stream/metrics-dotnet_synth*.otel-default`.
 *
 * Usage (from the repo root; the scenario has no short-name alias):
 *   node scripts/synthtrace x-pack/solutions/observability/plugins/apm/test/scenarios/dotnet_otel_native_metrics.ts --from=now-8h --to=now
 *   node scripts/synthtrace x-pack/solutions/observability/plugins/apm/test/scenarios/dotnet_otel_native_metrics.ts --from=now-8h --to=now --scenarioOpts temporality=cumulative,gap=true
 *   node scripts/synthtrace x-pack/solutions/observability/plugins/apm/test/scenarios/dotnet_otel_native_metrics.ts --from=now-8h --to=now --scenarioOpts layout=exporter
 */

import type { Client } from '@elastic/elasticsearch';
import type { IndicesPutIndexTemplateRequest } from '@elastic/elasticsearch/lib/api/types';
import type { Scenario } from '@kbn/synthtrace';
import { getSynthtraceEnvironment, withClient } from '@kbn/synthtrace';
import type { ApmFields } from '@kbn/synthtrace-client';
import { apm } from '@kbn/synthtrace-client';

const ENVIRONMENT = getSynthtraceEnvironment(__filename);

type Temporality = 'delta' | 'cumulative';
type Runtime = 'net10' | 'netfx';
/**
 * managed_otlp: one data stream for both, every counter mapped as a counter and
 *               `index.time_series.temporality_field` set, as the managed OTLP
 *               endpoint stores them (seen on 9.5.7). The dashboards need this.
 * exporter:     one data stream per temporality; delta counters mapped as gauges,
 *               which the dashboards' TS + RATE counter panels cannot read.
 */
type Layout = 'managed_otlp' | 'exporter';
const LAYOUTS: Layout[] = ['managed_otlp', 'exporter'];

const TEMPORALITIES: Temporality[] = ['delta', 'cumulative'];
const EXPORT_INTERVAL_MS = 60_000;
const INSTANCES = ['instance-1', 'instance-2'];
const MIB = 1024 * 1024;
const ERROR_TYPE = 'System.InvalidOperationException';
const BULK_CHUNK = 2000;

// Minutes the second instance of each service stops exporting for with gap=true;
// it then restarts with a new process start (cumulative counters reset).
const GAP_MINUTES = 20;

const DEFAULT_SCENARIO_OPTS: { temporality: Temporality | 'both'; layout: Layout; gap: boolean } = {
  temporality: 'both',
  layout: 'managed_otlp',
  gap: false,
};

const dataStreamPrefix = (temporality: Temporality, layout: Layout) =>
  layout === 'managed_otlp' ? 'metrics-dotnet_synth' : `metrics-dotnet_synth_${temporality}`;
const dataStreamName = (temporality: Temporality, layout: Layout) =>
  `${dataStreamPrefix(temporality, layout)}.otel-default`;

interface ServiceConfig {
  name: string;
  agentName: string;
  runtimeVersion: string;
  runtime: Runtime;
  temporality: Temporality;
}

const SERVICES: ServiceConfig[] = [
  {
    name: 'dotnet-edot-net10',
    agentName: 'opentelemetry/dotnet/elastic',
    runtimeVersion: '10.0.12',
    runtime: 'net10',
    temporality: 'delta',
  },
  {
    name: 'dotnet-edot-netfx',
    agentName: 'opentelemetry/dotnet/elastic',
    runtimeVersion: '4.8.9037.0',
    runtime: 'netfx',
    temporality: 'delta',
  },
  {
    name: 'dotnet-otel-net10',
    agentName: 'opentelemetry/dotnet',
    runtimeVersion: '10.0.12',
    runtime: 'net10',
    temporality: 'cumulative',
  },
  {
    name: 'dotnet-otel-netfx',
    agentName: 'opentelemetry/dotnet',
    runtimeVersion: '4.8.9037.0',
    runtime: 'netfx',
    temporality: 'cumulative',
  },
];

// Counter increments per export interval, per instance.
const PER_EXPORT = {
  cpuSeconds: { user: 12, system: 3 } as Record<string, number>,
  allocatedBytes: 60 * MIB,
  gcCollections: { gen0: 6, gen1: 4, gen2: 2 } as Record<string, number>,
  gcPauseSeconds: 1.2,
  jitSeconds: 0.6,
  jitMethods: 20,
  workItems: 600,
  lockContentions: 30,
  exceptions: 4,
};

const GAUGES = {
  workingSet: 256 * MIB,
  committed: 300 * MIB,
  fragmentation: MIB,
  timers: 5,
  assemblies: 120,
  tpThreads: 24,
  tpQueue: 3,
  objectsSize: 24 * MIB,
  processThreads: 30,
};

const HEAP_BYTES: Record<string, number> = {
  gen0: 8 * MIB,
  gen1: 4 * MIB,
  gen2: 16 * MIB,
  loh: 2 * MIB,
  poh: MIB,
};

// Built-in System.Runtime meter (.NET 9+)
const NET10_FIELDS = {
  cpuTime: 'dotnet.process.cpu.time',
  cpuMode: 'cpu.mode',
  workingSet: 'dotnet.process.memory.working_set',
  committed: 'dotnet.gc.last_collection.memory.committed_size',
  heapSize: 'dotnet.gc.last_collection.heap.size',
  generation: 'gc.heap.generation',
  fragmentation: 'dotnet.gc.last_collection.heap.fragmentation.size',
  allocated: 'dotnet.gc.heap.total_allocated',
  gcCollections: 'dotnet.gc.collections',
  gcPause: 'dotnet.gc.pause.time',
  tpWorkItems: 'dotnet.thread_pool.work_item.count',
  tpThreads: 'dotnet.thread_pool.thread.count',
  tpQueue: 'dotnet.thread_pool.queue.length',
  lockContentions: 'dotnet.monitor.lock_contentions',
  exceptions: 'dotnet.exceptions',
  errorType: 'error.type',
  assemblies: 'dotnet.assembly.count',
  timers: 'dotnet.timer.count',
  jitTime: 'dotnet.jit.compilation.time',
  jitMethods: 'dotnet.jit.compiled_methods',
} as const;

// What OpenTelemetry.Instrumentation.Runtime and .Process report on .NET Framework
const NETFX_FIELDS = {
  cpuTime: 'process.cpu.time',
  cpuMode: 'cpu.mode',
  workingSet: 'process.memory.usage',
  threads: 'process.thread.count',
  generation: 'generation',
  gcCollections: 'process.runtime.dotnet.gc.collections.count',
  objectsSize: 'process.runtime.dotnet.gc.objects.size',
  exceptions: 'process.runtime.dotnet.exceptions.count',
  assemblies: 'process.runtime.dotnet.assemblies.count',
} as const;

interface Doc {
  index: string;
  doc: Record<string, unknown>;
}

/** Yields the stored counter value: the increment (delta) or the running total (cumulative). */
class CounterState {
  private readonly totals = new Map<string, number>();

  constructor(private readonly temporality: Temporality) {}

  next(key: string, increment: number): number {
    if (this.temporality === 'delta') {
      return increment;
    }
    const total = (this.totals.get(key) ?? 0) + increment;
    this.totals.set(key, total);
    return total;
  }
}

interface ExportContext {
  counters: CounterState;
  base: Record<string, unknown>;
  index: string;
  // Synchronous counters are only exported for intervals in which they changed.
  exceptionFields: (field: string) => Record<string, number>;
  exportsExceptions: boolean;
  /**
   * Splits UpDownCounter values from counter values. The SDK keeps UpDownCounters
   * cumulative even under a delta preference, so for delta services they are
   * separate documents starting at process start. Cumulative services export
   * both in one document.
   */
  levelAndCounterDocs: (
    levelFields: Record<string, unknown>,
    counterFields: Record<string, unknown>,
    dimensions?: Record<string, unknown>
  ) => Doc[];
}

const cpuDocs = (
  { base, index, counters }: ExportContext,
  fields: { cpuTime: string; cpuMode: string }
): Doc[] =>
  Object.entries(PER_EXPORT.cpuSeconds).map(([mode, seconds]) => ({
    index,
    doc: {
      ...base,
      [fields.cpuMode]: mode,
      [fields.cpuTime]: counters.next(`cpu.${mode}`, seconds),
    },
  }));

function net10Docs(context: ExportContext): Doc[] {
  const { base, index, counters, exceptionFields, exportsExceptions, levelAndCounterDocs } =
    context;
  const f = NET10_FIELDS;

  const docs: Doc[] = [
    ...levelAndCounterDocs(
      {
        [f.workingSet]: GAUGES.workingSet,
        [f.committed]: GAUGES.committed,
        [f.tpThreads]: GAUGES.tpThreads,
        [f.tpQueue]: GAUGES.tpQueue,
        [f.timers]: GAUGES.timers,
        [f.assemblies]: GAUGES.assemblies,
      },
      {
        [f.allocated]: counters.next('allocated', PER_EXPORT.allocatedBytes),
        [f.gcPause]: counters.next('gcPause', PER_EXPORT.gcPauseSeconds),
        [f.jitTime]: counters.next('jitTime', PER_EXPORT.jitSeconds),
        [f.jitMethods]: counters.next('jitMethods', PER_EXPORT.jitMethods),
        [f.tpWorkItems]: counters.next('workItems', PER_EXPORT.workItems),
        [f.lockContentions]: counters.next('lockContentions', PER_EXPORT.lockContentions),
      }
    ),
    ...cpuDocs(context, f),
    ...Object.entries(HEAP_BYTES).flatMap(([generation, bytes]) =>
      levelAndCounterDocs(
        { [f.heapSize]: bytes, [f.fragmentation]: GAUGES.fragmentation },
        generation in PER_EXPORT.gcCollections
          ? {
              [f.gcCollections]: counters.next(
                `gc.${generation}`,
                PER_EXPORT.gcCollections[generation]
              ),
            }
          : {},
        { [f.generation]: generation }
      )
    ),
  ];

  if (exportsExceptions) {
    docs.push({
      index,
      doc: { ...base, [f.errorType]: ERROR_TYPE, ...exceptionFields(f.exceptions) },
    });
  }

  return docs;
}

function netfxDocs(context: ExportContext): Doc[] {
  const { base, index, counters, exceptionFields, exportsExceptions, levelAndCounterDocs } =
    context;
  const f = NETFX_FIELDS;

  return [
    ...levelAndCounterDocs(
      {
        [f.workingSet]: GAUGES.workingSet,
        [f.threads]: GAUGES.processThreads,
        [f.assemblies]: GAUGES.assemblies,
        [f.objectsSize]: GAUGES.objectsSize,
      },
      // Without an error.type attribute the exception counter shares the instance's dimensions.
      exportsExceptions ? exceptionFields(f.exceptions) : {}
    ),
    ...cpuDocs(context, f),
    ...Object.entries(PER_EXPORT.gcCollections).map(([generation, collections]) => ({
      index,
      doc: {
        ...base,
        [f.generation]: generation,
        [f.gcCollections]: counters.next(`gc.${generation}`, collections),
      },
    })),
  ];
}

function instanceDocs({
  service,
  instance,
  counters,
  timestamp,
  sampleIndex,
  processStart,
  layout,
}: {
  service: ServiceConfig;
  instance: string;
  counters: CounterState;
  timestamp: number;
  sampleIndex: number;
  processStart: number;
  layout: Layout;
}): Doc[] {
  const { temporality, runtime } = service;
  const instanceId = `${service.name}-${instance}`;
  const startTimestamp = temporality === 'delta' ? timestamp - EXPORT_INTERVAL_MS : processStart;
  const exceptionIncrement =
    temporality === 'delta' ? PER_EXPORT.exceptions * 2 : PER_EXPORT.exceptions;

  const index = dataStreamName(temporality, layout);
  const base: Record<string, unknown> = {
    '@timestamp': new Date(timestamp).toISOString(),
    start_timestamp: new Date(startTimestamp).toISOString(),
    temporality,
    'processor.event': 'metric',
    'metricset.name': 'app',
    'service.name': service.name,
    'service.environment': ENVIRONMENT,
    'service.instance.id': instanceId,
    'service.node.name': instanceId,
    'host.name': `${instanceId}-host`,
    'agent.name': service.agentName,
    'telemetry.sdk.name': 'opentelemetry',
    'telemetry.sdk.language': 'dotnet',
    // Resource attributes from the ProcessRuntime detector, as on real metrics. The
    // newest document picks the dashboard, so without them .NET Framework would get
    // the .NET 10 dashboard.
    'process.runtime.name': runtime === 'netfx' ? '.NET Framework' : '.NET',
    'process.runtime.version': service.runtimeVersion,
  };
  const levelBase = {
    ...base,
    start_timestamp: new Date(processStart).toISOString(),
    temporality: 'cumulative',
  };

  const levelAndCounterDocs: ExportContext['levelAndCounterDocs'] = (
    levelFields,
    counterFields,
    dimensions = {}
  ) => {
    const hasCounters = Object.keys(counterFields).length > 0;
    if (temporality === 'cumulative') {
      return [{ index, doc: { ...base, ...dimensions, ...levelFields, ...counterFields } }];
    }
    return [
      { index, doc: { ...levelBase, ...dimensions, ...levelFields } },
      ...(hasCounters ? [{ index, doc: { ...base, ...dimensions, ...counterFields } }] : []),
    ];
  };

  const context: ExportContext = {
    counters,
    index,
    base,
    exportsExceptions: temporality === 'cumulative' || sampleIndex % 2 === 0,
    exceptionFields: (field) => ({ [field]: counters.next('exceptions', exceptionIncrement) }),
    levelAndCounterDocs,
  };

  return runtime === 'net10' ? net10Docs(context) : netfxDocs(context);
}

const KEYWORD = { type: 'keyword' };
const DIMENSION = { type: 'keyword', time_series_dimension: true };

function templateMappings(temporality: Temporality, layout: Layout): Record<string, unknown> {
  // The Elasticsearch exporter maps cumulative sums as counters and delta sums as gauges;
  // managed OTLP maps both as counters and tells them apart by the temporality field.
  const counterMetric =
    layout === 'managed_otlp' || temporality === 'cumulative' ? 'counter' : 'gauge';
  const counter = (type: 'long' | 'double') => ({ type, time_series_metric: counterMetric });
  const gauge = (type: 'long' | 'double') => ({ type, time_series_metric: 'gauge' });
  const net10 = NET10_FIELDS;
  const netfx = NETFX_FIELDS;

  return {
    '@timestamp': { type: 'date' },
    start_timestamp: { type: 'date_nanos' },
    // A dimension, so a delta service's cumulative UpDownCounter documents and its
    // delta counter documents for the same instance and timestamp are separate series.
    temporality: DIMENSION,
    'processor.event': KEYWORD,
    'metricset.name': KEYWORD,
    'service.environment': KEYWORD,
    'service.node.name': KEYWORD,
    'host.name': KEYWORD,
    'agent.name': KEYWORD,
    'telemetry.sdk.name': KEYWORD,
    'telemetry.sdk.language': KEYWORD,
    'process.runtime.name': KEYWORD,
    'process.runtime.version': KEYWORD,
    'service.name': DIMENSION,
    'service.instance.id': DIMENSION,
    'cpu.mode': DIMENSION,
    [net10.generation]: DIMENSION,
    [netfx.generation]: DIMENSION,
    [net10.errorType]: DIMENSION,

    [net10.cpuTime]: counter('double'),
    [net10.allocated]: counter('long'),
    [net10.gcCollections]: counter('long'),
    [net10.gcPause]: counter('double'),
    [net10.jitTime]: counter('double'),
    [net10.jitMethods]: counter('long'),
    [net10.tpWorkItems]: counter('long'),
    [net10.lockContentions]: counter('long'),
    [net10.exceptions]: counter('long'),
    [net10.workingSet]: gauge('long'),
    [net10.committed]: gauge('long'),
    [net10.heapSize]: gauge('long'),
    [net10.fragmentation]: gauge('long'),
    [net10.tpThreads]: gauge('long'),
    [net10.tpQueue]: gauge('long'),
    [net10.timers]: gauge('long'),
    [net10.assemblies]: gauge('long'),

    [netfx.cpuTime]: counter('double'),
    [netfx.gcCollections]: counter('long'),
    [netfx.exceptions]: counter('long'),
    [netfx.workingSet]: gauge('double'),
    [netfx.threads]: gauge('long'),
    [netfx.objectsSize]: gauge('long'),
    [netfx.assemblies]: gauge('long'),
  };
}

async function recreateDataStream(esClient: Client, temporality: Temporality, layout: Layout) {
  const prefix = dataStreamPrefix(temporality, layout);
  await esClient.indices.putIndexTemplate({
    name: `${prefix}.otel`,
    index_patterns: [`${prefix}.otel-*`],
    data_stream: {},
    priority: 500,
    template: {
      settings: {
        'index.mode': 'time_series',
        'index.routing_path': ['service.name', 'service.instance.id'],
        // allow --from up to a week back
        'index.look_back_time': '7d',
        'index.mapping.total_fields.limit': 2000,
        ...(layout === 'managed_otlp'
          ? { 'index.time_series.temporality_field': 'temporality' }
          : {}),
      },
      mappings: { properties: templateMappings(temporality, layout) },
    },
  } as unknown as IndicesPutIndexTemplateRequest);
}

async function bulkIndex(esClient: Client, docs: Doc[]) {
  for (let i = 0; i < docs.length; i += BULK_CHUNK) {
    const body = docs
      .slice(i, i + BULK_CHUNK)
      .flatMap(({ index, doc }) => [{ create: { _index: index } }, doc]);
    const res = await esClient.bulk({ body, refresh: i + BULK_CHUNK >= docs.length });
    if (res.errors) {
      const firstError = res.items.find((item) => item.create?.error)?.create?.error;
      throw new Error(`Bulk indexing failed: ${JSON.stringify(firstError)}`);
    }
  }
}

const scenario: Scenario<ApmFields> = async ({ from, to, logger, ...runOptions }) => {
  const scenarioOpts = {
    ...DEFAULT_SCENARIO_OPTS,
    ...((runOptions.scenarioOpts ?? {}) as Partial<typeof DEFAULT_SCENARIO_OPTS>),
  };
  const { temporality, layout, gap } = scenarioOpts;
  if (temporality !== 'both' && !TEMPORALITIES.includes(temporality)) {
    throw new Error(`Unknown temporality "${temporality}"; expected delta, cumulative or both`);
  }
  if (!LAYOUTS.includes(layout)) {
    throw new Error(`Unknown layout "${layout}"; expected ${LAYOUTS.join(' or ')}`);
  }

  const temporalities = TEMPORALITIES.filter((t) => temporality === 'both' || t === temporality);
  const services = SERVICES.filter((s) => temporalities.includes(s.temporality));
  // With gap=true the second instance stops for GAP_MINUTES starting an hour before the
  // end of the range, so the gap shows on every range from 1 hour up.
  const gapStart =
    from + Math.floor((to - from - 60 * 60_000) / EXPORT_INTERVAL_MS) * EXPORT_INTERVAL_MS;
  const gapEnd = gapStart + GAP_MINUTES * 60_000;

  return {
    bootstrap: async (_clients, _kibanaClient, esClient: Client) => {
      // Every layout's data streams, so switching layout never leaves stale data behind.
      await esClient.indices
        .deleteDataStream({ name: 'metrics-dotnet_synth*.otel-default' })
        .catch(() => {});
      const streamTemporalities =
        layout === 'managed_otlp' ? temporalities.slice(0, 1) : temporalities;
      for (const t of streamTemporalities) {
        await recreateDataStream(esClient, t, layout);
      }

      const docs: Doc[] = [];
      for (const service of services) {
        for (const [instanceIndex, instance] of INSTANCES.entries()) {
          const restarts = gap && instanceIndex === 1;
          let counters = new CounterState(service.temporality);
          let processStart = from;
          let sampleIndex = 0;
          for (let timestamp = from; timestamp <= to; timestamp += EXPORT_INTERVAL_MS) {
            if (restarts && timestamp >= gapStart && timestamp < gapEnd) {
              continue;
            }
            if (restarts && timestamp === gapEnd) {
              counters = new CounterState(service.temporality);
              processStart = gapEnd - EXPORT_INTERVAL_MS;
            }
            docs.push(
              ...instanceDocs({
                service,
                instance,
                counters,
                timestamp,
                sampleIndex,
                processStart,
                layout,
              })
            );
            sampleIndex++;
          }
        }
      }

      logger.info(
        `Indexing ${docs.length} OTel-native .NET metric docs for ${services
          .map(({ name }) => name)
          .join(', ')}`
      );
      await bulkIndex(esClient, docs);
    },

    // Transactions so the services appear in the APM UI, and so the
    // service-agent API returns the telemetry.sdk.* + runtime version that
    // drive static dashboard selection.
    generate: ({ range, clients: { apmEsClient } }) => {
      return withClient(
        apmEsClient,
        services.flatMap(({ name, agentName, runtimeVersion }) =>
          INSTANCES.map((instanceName) => {
            const instance = apm
              .service({ name, environment: ENVIRONMENT, agentName })
              .instance(`${name}-${instanceName}`);

            instance.overrides({
              'service.runtime.name': '.NET',
              'service.runtime.version': runtimeVersion,
              'telemetry.sdk.name': 'opentelemetry',
              'telemetry.sdk.language': 'dotnet',
            } as Partial<ApmFields>);

            return range
              .interval('1m')
              .rate(5)
              .generator((timestamp) =>
                instance
                  .transaction({ transactionName: 'GET /api/data' })
                  .timestamp(timestamp)
                  .duration(200)
                  .success()
              );
          })
        )
      );
    },
  };
};

export default scenario;
