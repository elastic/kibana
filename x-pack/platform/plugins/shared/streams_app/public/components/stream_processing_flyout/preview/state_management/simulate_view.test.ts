/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import {
  toSimulateRequest,
  toSimulateRequestBody,
  type KeyedProcessor,
  type SimulateInput,
  type SimulateRequest,
} from '../../../../services/unit_preview/simulate_target';
import { LOG_RECORDS } from '../../../../services/unit_preview_client/fixture_otlp_records';
import {
  createSimulateFixtureResponse,
  type SimulateFixtureScenario,
} from '../../../../services/unit_preview_client/fixture_simulate';
import type { DraftProcessor } from '../../../../services/unit_processing';
import { SAMPLE_PREVIEW_PIPELINE_SLOT, SAMPLE_PREVIEW_UNIT } from '../sample_preview_fixtures';
import { NO_SIMULATE_VIEW, toSimulateView } from './simulate_view';
import { createUnitPreviewSession } from './unit_preview_session';
import type { SimulateResult } from './unit_simulate_machine';

const processor = (description: string, id?: string): DraftProcessor => ({
  ...(id ? { id } : {}),
  type: 'add_fields',
  description,
  supported_telemetry: ['logs'],
  config: [],
});

const LIST: KeyedProcessor[] = [
  { key: 'step-0', processor: processor('saved', 'parse') },
  { key: 'step-1', processor: processor('new') },
];
const SAMPLED = LOG_RECORDS.slice(0, 8);

const requestFor = (change: Partial<SimulateInput> = {}): SimulateRequest => {
  const request = toSimulateRequest({
    unit: SAMPLE_PREVIEW_UNIT,
    slot: SAMPLE_PREVIEW_PIPELINE_SLOT,
    signal: 'logs',
    sampled: SAMPLED,
    processors: LIST,
    ...change,
  });
  if (!request) {
    throw new Error('The input has nothing to simulate');
  }
  return request;
};

const resultOf = (
  request: SimulateRequest,
  scenario: SimulateFixtureScenario = 'stepFailed'
): SimulateResult => ({
  request,
  response: createSimulateFixtureResponse(scenario, toSimulateRequestBody(request)),
});

type ViewContext = Parameters<typeof toSimulateView>[0]['context'];

const contextWith = (change: Partial<ViewContext>): ViewContext => ({
  wanted: undefined,
  mode: 'list',
  results: {},
  failure: undefined,
  sessionStopped: undefined,
  ...change,
});

const view = (change: Partial<ViewContext>, isRunning = false) =>
  toSimulateView({ context: contextWith(change), isRunning, signal: 'logs', sampled: SAMPLED });

describe('toSimulateView', () => {
  it('shows nothing before an answer', () => {
    expect(view({})).toEqual(NO_SIMULATE_VIEW);
    expect(view({ wanted: requestFor() }, true)).toEqual({ ...NO_SIMULATE_VIEW, isRunning: true });
  });

  it('reads the answer against the sampled records and by the keys of the processors', () => {
    const request = requestFor();
    const shown = resultOf(request);

    const { result, isKept } = view({ wanted: request, results: { logs: { shown } } });

    expect(isKept).toBe(false);
    expect(result?.pairs.map(({ record }) => record)).toEqual(SAMPLED);
    expect(result?.pairs[1].status).toBe('partially_parsed');
    expect(Object.keys(result?.stepsByKey ?? {})).toEqual(['step-0', 'step-1']);
    expect(result?.stepsByKey['step-0'].counts.failed).toBe(2);
    expect(result?.stepsByKey['step-1'].counts.changed).toBe(8);
  });

  it('has no counts when the steps of the answer are not the processors that were sent', () => {
    const request = requestFor();
    const shown = resultOf(request);
    const oneStep: SimulateResult = {
      request,
      response: { ...shown.response, steps: shown.response.steps.slice(0, 1) },
    };

    const { result } = view({ wanted: request, results: { logs: { shown: oneStep } } });

    expect(result?.stepsByKey).toEqual({});
    expect(result?.pairs).toHaveLength(8);
  });

  it('does not show an answer with other records than it was asked for', () => {
    const request = requestFor({ sampled: [...SAMPLED] });

    const { result } = view({ wanted: request, results: { logs: { shown: resultOf(request) } } });

    expect(result).toBeUndefined();
  });

  it('shows nothing of another signal, or when there is nothing to simulate any more', () => {
    const request = requestFor();
    const results = { logs: { shown: resultOf(request) } };

    expect(
      toSimulateView({
        context: contextWith({ wanted: request, results }),
        isRunning: false,
        signal: 'traces',
        sampled: SAMPLED,
      }).result
    ).toBeUndefined();
    expect(
      toSimulateView({
        context: contextWith({ wanted: request, results }),
        isRunning: false,
        signal: undefined,
        sampled: undefined,
      }).result
    ).toBeUndefined();
    expect(view({ wanted: undefined, results }).result).toBeUndefined();
  });

  it('keeps the answer on screen while a newer call is waited for, without calling it kept', () => {
    const shown = resultOf(requestFor());
    const wanted = requestFor({ outputAtKey: 'step-0' });

    const waiting = view({ wanted, results: { logs: { shown } } }, true);

    expect(waiting.result?.request).toBe(shown.request);
    expect(waiting.isKept).toBe(false);
  });

  it('says that the answer is kept from before when nothing newer is on its way', () => {
    const request = requestFor();
    const results = { logs: { shown: resultOf(request) } };
    const failure = { kind: 'rejectedDraft' as const, diagnostics: [] };

    expect(view({ wanted: request, mode: 'hold', results }).isKept).toBe(true);
    expect(
      view({ wanted: requestFor({ outputAtKey: 'step-0' }), mode: 'draft', results, failure })
    ).toMatchObject({ isKept: true, failure, mode: 'draft' });
    expect(view({ wanted: request, mode: 'hold', results: {} }).isKept).toBe(false);
  });

  it('gives the same result for the same answer, so the table keeps its rows', () => {
    const request = requestFor();
    const results = { logs: { shown: resultOf(request) } };

    const first = view({ wanted: request, results });
    const again = view({ wanted: requestFor({ outputAtKey: 'step-0' }), results }, true);

    expect(again.result).toBe(first.result);
    expect(
      view({ wanted: request, results: { logs: { shown: resultOf(request) } } }).result
    ).not.toBe(first.result);
  });

  it('locates the diagnostics of a draft that does not compile in the unit that was sent', () => {
    const wanted = requestFor();
    // The new processor is the third of the unit that was sent, and it is not in the staged one.
    const diagnostics = [
      { code: 'E101_OTTL_PARSE', message: 'in the new processor', path: '/processors/2/config/0' },
      { code: 'E200', message: 'in a destination', path: '/destinations/0/config/0' },
    ];

    const located = view({ wanted, failure: { kind: 'rejectedDraft', diagnostics } });

    expect(wanted.target.unit.unit.processors?.[2].id).toBe(wanted.target.processorIds[1]);
    expect(located.diagnostics).toEqual({
      inNode: [diagnostics[0]],
      elsewhere: [diagnostics[1]],
    });
    expect(view({ wanted, failure: { kind: 'busy' } }).diagnostics).toBeUndefined();
  });

  it('passes on that the session stopped simulating', () => {
    const sessionStopped = { kind: 'notAvailable' as const };

    expect(view({ sessionStopped })).toEqual({ ...NO_SIMULATE_VIEW, sessionStopped });
  });
});

describe('createUnitPreviewSession', () => {
  it('lets every call be made at first', () => {
    const session = createUnitPreviewSession();

    expect(session.getStopped('sample')).toBeUndefined();
    expect(session.getStopped('simulate')).toBeUndefined();
  });

  it('stops only the call that is not available', () => {
    const session = createUnitPreviewSession();

    session.stop('simulate', { kind: 'notAvailable' });

    expect(session.getStopped('simulate')).toEqual({ kind: 'notAvailable' });
    expect(session.getStopped('sample')).toBeUndefined();
  });

  it('stops every call when there is no preview service', () => {
    const session = createUnitPreviewSession();

    session.stop('sample', { kind: 'notConfigured' });

    expect(session.getStopped('sample')).toEqual({ kind: 'notConfigured' });
    expect(session.getStopped('simulate')).toEqual({ kind: 'notConfigured' });
  });
});
