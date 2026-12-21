/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JOURNEY_EXIT_NODE_ID } from '../../../common/journeys';
import { EVENT_EXCEPTION, EVENT_RAGE_CLICK } from '../../../common/otel_data';
import { modelJourney, type BuildJourneyOptions } from './build_journey';
import { journeyMoveSignals } from './get_journey';
import { encodeStepEvent, type JourneySessionRow } from './journey_queries';
import type { StepEvidenceRow } from './step_evidence';

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const minute = (count: number) => T0 + count * 60_000;
const iso = (time: number) => new Date(time).toISOString();
const CART = 'page:/cart';
const CHECKOUT = 'page:/checkout';

const OPTIONS: BuildJourneyOptions = {
  direction: 'startsWith',
  anchor: { type: 'page', key: '/cart' },
  steps: 3,
  combineRepeated: false,
};

/** A session's row, its page steps a minute apart from `T0`. */
const row = (session: string, steps: string[]): JourneySessionRow => ({
  session,
  step_events: steps.map((step, index) =>
    encodeStepEvent({ id: step, at: minute(index), page: step, isLoad: false })
  ),
  events: steps.length,
  matching_sessions: 0,
});

const evidence = (session: string, event: string): StepEvidenceRow => ({
  session,
  '@timestamp': iso(minute(0.5)),
  step: CART,
  event,
  error_type: 'Error',
  error_message: 'x',
  selector: '#pay',
  vital: null,
  vital_value: null,
});

describe('journeyMoveSignals', () => {
  const wentOn = Array.from({ length: 12 }, (_, index) => `on-${index}`);
  const left = ['left-0', 'left-1', 'left-2'];
  const model = modelJourney(
    [...wentOn.map((id) => row(id, [CART, CHECKOUT])), ...left.map((id) => row(id, [CART]))],
    OPTIONS
  );
  const moves = journeyMoveSignals(model, new Set([...wentOn, ...left]), [
    ...wentOn.slice(0, 9).map((id) => evidence(id, EVENT_EXCEPTION)),
    evidence('on-0', EVENT_RAGE_CLICK),
  ]);
  const moveTo = (offset: number, target: string) =>
    moves.find((move) => move.target.offset === offset && move.target.id === target);

  it('times each move and gives the shares of its sessions that hit trouble on the step they left', () => {
    expect(moveTo(1, CHECKOUT)).toEqual({
      source: { offset: 0, id: CART },
      target: { offset: 1, id: CHECKOUT },
      medianMs: 60_000,
      p75Ms: 60_000,
      jsErrors: 9 / 12,
      frustration: 1 / 12,
    });
  });

  it('gives a move to an exit its shares but no time', () => {
    expect(moveTo(2, JOURNEY_EXIT_NODE_ID)).toEqual({
      source: { offset: 1, id: CHECKOUT },
      target: { offset: 2, id: JOURNEY_EXIT_NODE_ID },
      medianMs: null,
      p75Ms: null,
      jsErrors: 0,
      frustration: 0,
    });
  });

  it('says nothing of a move with too few sessions', () => {
    expect(moveTo(1, JOURNEY_EXIT_NODE_ID)).toMatchObject({
      medianMs: null,
      p75Ms: null,
      jsErrors: null,
      frustration: null,
    });
  });
});
