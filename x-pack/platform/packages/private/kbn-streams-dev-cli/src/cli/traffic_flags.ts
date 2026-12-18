/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFlagError } from '@kbn/dev-cli-errors';
import type { FlagOptions, FlagsReader } from '@kbn/dev-cli-runner';
import type { FieldsSpec, Signal, TrafficScenario } from '../lib/traffic';
import {
  DEFAULT_SCENARIO_ID,
  SIGNALS,
  STANDALONE_BASE,
  TRAFFIC_SCENARIOS,
  findTrafficScenario,
  isSignal,
  loadFieldsFile,
  parseInlineField,
  withInlineFields,
} from '../lib/traffic';

/** How traffic is shaped, as read from the command line. */
export interface TrafficFlags {
  /** The application to simulate; unset when a fields file is the whole schema. */
  scenario?: TrafficScenario;
  /** Custom fields to merge into the scenario's telemetry, or to generate on their own. */
  fields?: FieldsSpec;
  requestsPerInterval: number;
  intervalMs: number;
  errorRate: number;
  failureStoreRate: number;
  rejectedRate: number;
  batchSize: number;
  seed: number;
  once: boolean;
  durationMs?: number;
  /** Sources to send to; empty means every source of the published unit. */
  sources: string[];
  /** Signals to send; empty means every signal each source declares. */
  signals: Signal[];
  /** Set together to send to a source created in the UI, with the key the UI generated. */
  endpoint?: string;
  apiKey?: string;
  projectId?: string;
}

const DEFAULT_REQUESTS = 5;
const DEFAULT_INTERVAL_SECONDS = 5;
const DEFAULT_ERROR_RATE = 0.05;
const DEFAULT_FAILURE_STORE_RATE = 0.02;
const DEFAULT_REJECTED_RATE = 0;
const DEFAULT_BATCH_SIZE = 200;

/** Flags shared by `traffic` and `up`. */
export const TRAFFIC_FLAGS: FlagOptions = {
  string: [
    'scenario',
    'fields',
    'field',
    'rate',
    'interval',
    'error-rate',
    'failure-store-rate',
    'rejected-rate',
    'batch-size',
    'seed',
    'duration',
    'source',
    'signal',
    'endpoint',
    'api-key',
    'project-id',
  ],
  boolean: ['once'],
  help: `
  --scenario             application to simulate: ${TRAFFIC_SCENARIOS.map(({ id }) => id).join(
    ', '
  )} (default ${DEFAULT_SCENARIO_ID}),
                         or ${STANDALONE_BASE} to generate only what --fields describes
  --fields               YAML file of custom fields and cases to merge into the scenario's
                         telemetry, or with \`base: ${STANDALONE_BASE}\` the whole schema to generate
  --field                name=value constant to put on everything sent; repeat for several
  --rate                 simulated user requests per interval; each one is a trace through
                         several services, which log and measure it (default ${DEFAULT_REQUESTS})
  --interval             seconds between intervals (default ${DEFAULT_INTERVAL_SECONDS})
  --error-rate           share of requests, 0 to 1, that fail inside the application (default ${DEFAULT_ERROR_RATE})
  --failure-store-rate   share of log records and documents, 0 to 1, that Elasticsearch
                         cannot index and redirects to the failure store (default ${DEFAULT_FAILURE_STORE_RATE})
  --rejected-rate        share of requests to sources, 0 to 1, sent with an unknown API key,
                         which the ingest collector refuses with 401 (default ${DEFAULT_REJECTED_RATE})
  --batch-size           most log records, spans or documents per request (default ${DEFAULT_BATCH_SIZE})
  --seed                 makes the generated telemetry repeatable
  --once                 send one interval and stop
  --duration             stop after this many seconds (default: until Ctrl-C)
  --source               source id to send to; repeat for several (default: every source of the published unit)
  --signal               signal to send: ${SIGNALS.join(', ')}; repeat for several
                         (default: every signal a source declares)
  --endpoint             a source's endpoint copied from the map (OTLP, bulk or remote write), with --api-key
  --api-key              the API key the map generated for that source [$STREAMS_SOURCE_API_KEY]
  --project-id           project the endpoint belongs to (default: the local project)`,
};

const readNumber = (
  flagsReader: FlagsReader,
  flag: string,
  fallback: number,
  { min, max, integer = false }: { min: number; max?: number; integer?: boolean }
): number => {
  const raw = flagsReader.string(flag);
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  const inRange = Number.isFinite(value) && value >= min && (max === undefined || value <= max);
  if (!inRange || (integer && !Number.isInteger(value))) {
    const range = max === undefined ? `at least ${min}` : `between ${min} and ${max}`;
    throw createFlagError(`--${flag} must be ${integer ? 'a whole number' : 'a number'} ${range}`);
  }
  return value;
};

const readRate = (flagsReader: FlagsReader, flag: string, fallback: number): number =>
  readNumber(flagsReader, flag, fallback, { min: 0, max: 1 });

/** Reads and validates the traffic flags. */
export const readTrafficFlags = (
  flagsReader: FlagsReader,
  env: NodeJS.ProcessEnv = process.env
): TrafficFlags => {
  const fieldsPath = flagsReader.string('fields');
  const fields = withInlineFields(
    fieldsPath === undefined ? undefined : loadFieldsFile(fieldsPath),
    (flagsReader.arrayOfStrings('field') ?? []).map(parseInlineField)
  );

  // The flag wins over the file's `base`, so one file can be tried on another scenario.
  const scenarioFlag = flagsReader.string('scenario');
  const scenarioId = scenarioFlag ?? fields?.base ?? DEFAULT_SCENARIO_ID;
  const scenario = scenarioId === STANDALONE_BASE ? undefined : findTrafficScenario(scenarioId);
  if (!scenario && scenarioId !== STANDALONE_BASE) {
    throw createFlagError(
      `${
        scenarioFlag === undefined ? `\`base\` of ${fieldsPath}` : '--scenario'
      } "${scenarioId}" is not one of ${[
        ...TRAFFIC_SCENARIOS.map(({ id }) => id),
        STANDALONE_BASE,
      ].join(', ')}`
    );
  }
  if (!scenario && (fields?.fields.length ?? 0) === 0) {
    throw createFlagError(
      `Without a scenario there is nothing to generate: pass --fields with at least one field`
    );
  }

  const endpoint = flagsReader.string('endpoint');
  const apiKeyFlag = flagsReader.string('api-key');
  const apiKey = apiKeyFlag ?? env.STREAMS_SOURCE_API_KEY;
  const sources = flagsReader.arrayOfStrings('source') ?? [];
  if (endpoint && !apiKey) {
    throw createFlagError(
      '--endpoint needs --api-key (or $STREAMS_SOURCE_API_KEY): the key the map generated for the source'
    );
  }
  if (apiKeyFlag && !endpoint) {
    throw createFlagError(
      '--api-key needs --endpoint: without one, Kibana mints the keys of the published sources'
    );
  }
  if (endpoint && sources.length > 0) {
    throw createFlagError('Pass --endpoint or --source, not both: the endpoint names its source.');
  }

  const signals = flagsReader.arrayOfStrings('signal') ?? [];
  const unknownSignal = signals.find((signal) => !isSignal(signal));
  if (unknownSignal !== undefined) {
    throw createFlagError(`--signal "${unknownSignal}" is not one of ${SIGNALS.join(', ')}`);
  }

  const durationSeconds = flagsReader.string('duration');

  return {
    scenario,
    fields,
    requestsPerInterval: readNumber(flagsReader, 'rate', DEFAULT_REQUESTS, {
      min: 1,
      integer: true,
    }),
    intervalMs: readNumber(flagsReader, 'interval', DEFAULT_INTERVAL_SECONDS, { min: 0.1 }) * 1000,
    errorRate: readRate(flagsReader, 'error-rate', DEFAULT_ERROR_RATE),
    failureStoreRate: readRate(flagsReader, 'failure-store-rate', DEFAULT_FAILURE_STORE_RATE),
    rejectedRate: readRate(flagsReader, 'rejected-rate', DEFAULT_REJECTED_RATE),
    batchSize: readNumber(flagsReader, 'batch-size', DEFAULT_BATCH_SIZE, {
      min: 1,
      integer: true,
    }),
    seed: readNumber(flagsReader, 'seed', Date.now() % 1_000_000, { min: 0, integer: true }),
    once: flagsReader.boolean('once'),
    durationMs:
      durationSeconds === undefined
        ? undefined
        : readNumber(flagsReader, 'duration', 0, { min: 1 }) * 1000,
    sources,
    signals: signals.filter(isSignal),
    endpoint: endpoint && apiKey ? endpoint : undefined,
    apiKey: endpoint ? apiKey : undefined,
    projectId: flagsReader.string('project-id'),
  };
};
