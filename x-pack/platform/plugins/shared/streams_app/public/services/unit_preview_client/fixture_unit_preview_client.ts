/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  UnitPreviewRecord,
  UnitPreviewSampleResponse,
  UnitPreviewSignal,
  UnitPreviewSimulateRequest,
} from '@kbn/streams-plugin/common';
import { DOC_RECORDS, LOG_RECORDS, SPAN_RECORDS } from './fixture_otlp_records';
import {
  SIMULATE_FAILED_PREFIX,
  createSimulateFixtureResponse,
  rejectedDraftPath,
  type SimulateFixtureScenario,
} from './fixture_simulate';
import type { UnitPreviewClient } from './types';

/**
 * What the fixture client answers to `sample`.
 * - `records`: a full page, with records that went elsewhere and a problem on the way.
 * - `budget`: a partial read that stopped with older data left.
 * - `exhaustedElsewhere`: no records, because the draft sends them all elsewhere.
 * - `notProvisioned`, `noData`: no records, with the reason.
 * - `rejectedDraftInNode`, `rejectedDraftElsewhere`: a draft that does not compile.
 * - `busy`: a 429 on the first call for a signal, then `records`.
 * - `slow`: `records`, after a delay.
 * - The others are the errors of the route, one per status.
 */
export type SampleFixtureScenario =
  | 'records'
  | 'budget'
  | 'exhaustedElsewhere'
  | 'notProvisioned'
  | 'noData'
  | 'rejectedDraftInNode'
  | 'rejectedDraftElsewhere'
  | 'refused'
  | 'forbidden'
  | 'notFound'
  | 'busy'
  | 'notAvailable'
  | 'notConfigured'
  | 'failed'
  | 'tooLarge'
  | 'slow';

/** The delay of the `slow` scenario when none is given. */
export const SLOW_SAMPLE_DELAY_MS = 4000;

const RECORDS_BY_SIGNAL: Record<UnitPreviewSignal, UnitPreviewRecord[]> = {
  logs: LOG_RECORDS,
  docs: DOC_RECORDS,
  traces: SPAN_RECORDS,
  // The pane does not show metrics, so it never asks for them.
  metrics: [],
};

const recordsResponse = (signal: UnitPreviewSignal): UnitPreviewSampleResponse => ({
  records: RECORDS_BY_SIGNAL[signal],
  scanned: 2340,
  elsewhere: [
    { pipeline: 'main', route: 1, count: 1800 },
    { pipeline: 'main', discarded: true, count: 400 },
    { pipeline: 'main', step: 0, dropped: true, count: 40 },
  ],
  problems: [
    {
      pipeline: 'main',
      route: 0,
      effect: 'misrouted',
      message: 'ParseJSON(log.body): invalid character "G" looking for beginning of value',
      count: 12,
    },
  ],
  cursor: 'fixture-cursor',
  reason: 'limit',
});

const RESPONSES: Record<
  'records' | 'budget' | 'exhaustedElsewhere' | 'notProvisioned' | 'noData',
  (signal: UnitPreviewSignal) => UnitPreviewSampleResponse
> = {
  records: recordsResponse,
  budget: (signal) => ({
    records: RECORDS_BY_SIGNAL[signal].slice(0, 7),
    scanned: 48200,
    elsewhere: [{ pipeline: 'main', route: 0, count: 48193 }],
    problems: [],
    cursor: 'fixture-cursor',
    reason: 'budget',
  }),
  exhaustedElsewhere: (signal) => ({
    records: [],
    scanned: 4240,
    elsewhere: [
      { pipeline: 'main', route: 1, count: 1800 },
      { pipeline: 'main', discarded: true, count: 400 },
      { pipeline: 'main', step: 0, dropped: true, count: 40 },
      // Logs and docs share a topic, so the other one is reported when it is what flows.
      { signal: signal === 'docs' ? 'logs' : 'docs', count: 2000 },
    ],
    problems: [],
    reason: 'exhausted',
  }),
  notProvisioned: () => ({
    records: [],
    scanned: 0,
    elsewhere: [],
    problems: [],
    reason: 'not_provisioned',
  }),
  noData: () => ({ records: [], scanned: 0, elsewhere: [], problems: [], reason: 'no_data' }),
};

const isResponseScenario = (scenario: SampleFixtureScenario): scenario is keyof typeof RESPONSES =>
  scenario in RESPONSES;

const ERROR_NAMES: Record<number, string> = {
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  413: 'Payload Too Large',
  429: 'Too Many Requests',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

/**
 * An error as the repository client raises it for a failed call of the route: an HTTP error with
 * the body Kibana answered. What the service said is in `attributes.data`, not in the message.
 */
export const createPreviewRouteError = (
  statusCode: number,
  message: string,
  data?: Record<string, unknown>
): Error =>
  Object.assign(new Error(ERROR_NAMES[statusCode] ?? 'Error'), {
    name: 'HttpFetchError',
    request: {},
    body: {
      statusCode,
      error: ERROR_NAMES[statusCode] ?? 'Error',
      message,
      ...(data ? { attributes: { data } } : {}),
    },
  });

const SAMPLE_FAILED_PREFIX = 'Failed to sample records for the pipeline preview';

const ERRORS: Record<
  Exclude<SampleFixtureScenario, keyof typeof RESPONSES | 'busy' | 'slow'>,
  () => Error
> = {
  // The first processor of the unit as sent, with a JSON pointer, as the compiler reports it.
  rejectedDraftInNode: () =>
    createPreviewRouteError(400, `${SAMPLE_FAILED_PREFIX}: the draft does not compile.`, {
      valid: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'E101_OTTL_PARSE',
          message: 'statement 1: unexpected token "=="; expected "="',
          path: '/processors/0/config/0',
        },
      ],
    }),
  // A destination, which no processing node owns.
  rejectedDraftElsewhere: () =>
    createPreviewRouteError(400, `${SAMPLE_FAILED_PREFIX}: the draft does not compile.`, {
      valid: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'E030_DESTINATION_CONFIG',
          message: 'destinations.0.config: index is required when mode is fixed',
        },
      ],
    }),
  refused: () =>
    createPreviewRouteError(400, `${SAMPLE_FAILED_PREFIX}: the service answered 400.`, {
      detail: 'node main does not carry the signal traces',
    }),
  forbidden: () =>
    createPreviewRouteError(
      403,
      'API [POST /internal/streams/unit/default/_sample] is unauthorized'
    ),
  notFound: () =>
    createPreviewRouteError(404, `${SAMPLE_FAILED_PREFIX}: the service answered 404.`, {
      detail: 'unit default is not known',
    }),
  tooLarge: () =>
    createPreviewRouteError(413, `${SAMPLE_FAILED_PREFIX}: the service answered 413.`, {
      detail: 'request body is larger than 4194304 bytes',
    }),
  notAvailable: () => createPreviewRouteError(501, 'The pipeline preview is not available yet.'),
  notConfigured: () =>
    createPreviewRouteError(
      503,
      'The pipeline preview is not configured: xpack.streams.preview.url is not set.'
    ),
  failed: () =>
    createPreviewRouteError(502, `${SAMPLE_FAILED_PREFIX}: the service answered 500.`, {
      detail: 'reading the unit topic: context deadline exceeded',
    }),
};

const createAbortError = () => new DOMException('The request was aborted', 'AbortError');

const waitOrAbort = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(createAbortError());
      return;
    }

    const timeout = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timeout);
        reject(createAbortError());
      },
      { once: true }
    );
  });

const SIMULATE_ERRORS: Record<
  Extract<
    SimulateFixtureScenario,
    'rejectedDraft' | 'refused' | 'tooLarge' | 'alwaysBusy' | 'notAvailable' | 'failed'
  >,
  (request: UnitPreviewSimulateRequest) => Error
> = {
  rejectedDraft: (request) =>
    createPreviewRouteError(400, `${SIMULATE_FAILED_PREFIX}: the draft does not compile.`, {
      valid: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'E101_OTTL_PARSE',
          message: 'statement 1: unexpected token "=="; expected "="',
          path: rejectedDraftPath(request),
        },
      ],
    }),
  refused: () =>
    createPreviewRouteError(400, `${SIMULATE_FAILED_PREFIX}: the service answered 400.`, {
      detail: 'records[3] is not a log record',
    }),
  tooLarge: () =>
    createPreviewRouteError(413, `${SIMULATE_FAILED_PREFIX}: the service answered 413.`, {
      detail: 'request body is larger than 8388608 bytes',
    }),
  alwaysBusy: () =>
    createPreviewRouteError(429, `${SIMULATE_FAILED_PREFIX}: the service answered 429.`),
  notAvailable: () => createPreviewRouteError(501, 'The pipeline preview is not available yet.'),
  failed: () =>
    createPreviewRouteError(502, `${SIMULATE_FAILED_PREFIX}: the service answered 500.`, {
      detail: 'running the node: context deadline exceeded',
    }),
};

const isSimulateErrorScenario = (
  scenario: SimulateFixtureScenario
): scenario is keyof typeof SIMULATE_ERRORS => scenario in SIMULATE_ERRORS;

/**
 * Same interface as the real client, for stories, tests and local work while the preview service
 * can neither sample nor simulate. `scenario` is what `sample` answers: one scenario for every
 * signal, or one per signal (`records` for a signal that is left out), so a story can show logs
 * with records next to traces without data. `simulate` is what `simulate` answers, built from the
 * request. Errors are raised as the repository client raises them, so they go through
 * `toPreviewFailure`.
 */
export const createFixtureUnitPreviewClient = ({
  scenario,
  delayMs = 0,
  simulate = 'changed',
  simulateDelayMs = 0,
}: {
  scenario: SampleFixtureScenario | Partial<Record<UnitPreviewSignal, SampleFixtureScenario>>;
  delayMs?: number;
  simulate?: SimulateFixtureScenario;
  simulateDelayMs?: number;
}): UnitPreviewClient => {
  const calls = new Map<UnitPreviewSignal, number>();
  let simulateCalls = 0;

  return {
    simulate: async (request, { signal }) => {
      simulateCalls++;
      const wait =
        simulate === 'slow' && simulateDelayMs === 0 ? SLOW_SAMPLE_DELAY_MS : simulateDelayMs;
      if (wait > 0) {
        await waitOrAbort(wait, signal);
      } else if (signal.aborted) {
        throw createAbortError();
      }

      if (simulate === 'busy' && simulateCalls === 1) {
        throw SIMULATE_ERRORS.alwaysBusy(request);
      }
      if (isSimulateErrorScenario(simulate)) {
        throw SIMULATE_ERRORS[simulate](request);
      }
      return createSimulateFixtureResponse(simulate, request);
    },
    sample: async ({ signal: telemetry }, { signal }) => {
      const selected = typeof scenario === 'string' ? scenario : (scenario[telemetry] ?? 'records');
      const call = (calls.get(telemetry) ?? 0) + 1;
      calls.set(telemetry, call);

      const wait = selected === 'slow' && delayMs === 0 ? SLOW_SAMPLE_DELAY_MS : delayMs;
      if (wait > 0) {
        await waitOrAbort(wait, signal);
      } else if (signal.aborted) {
        throw createAbortError();
      }

      if (selected === 'busy') {
        if (call === 1) {
          throw createPreviewRouteError(429, `${SAMPLE_FAILED_PREFIX}: the service answered 429.`);
        }
        return recordsResponse(telemetry);
      }
      if (selected === 'slow') {
        return recordsResponse(telemetry);
      }
      if (isResponseScenario(selected)) {
        return RESPONSES[selected](telemetry);
      }
      throw ERRORS[selected]();
    },
  };
};
