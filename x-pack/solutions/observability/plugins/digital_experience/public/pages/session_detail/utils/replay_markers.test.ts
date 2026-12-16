/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionPageVisit, SessionTimelineEvent } from '../../../../common/sessions';
import { emptyWebVitals } from '../../../../common/sessions';
import { UNKNOWN_PAGE } from '../../../labels';
import { toReplayMarkers } from './replay_markers';

const START = Date.parse('2026-11-26T10:00:00.000Z');
const at = (offsetMs: number) => new Date(START + offsetMs).toISOString();

const visit = (page: string | null, offsetMs: number): SessionPageVisit => ({
  page,
  url: page ? `https://shop.example.com${page}` : null,
  startTime: at(offsetMs),
  endTime: at(offsetMs + 10_000),
  durationMs: 10_000,
  clickCount: 0,
  errorCount: 0,
  frustrationCount: 0,
  requestCount: 0,
  failedRequestCount: 0,
  transferSize: 0,
  webVitals: emptyWebVitals(),
  experience: 'good',
  load: null,
});

const event = (
  kind: SessionTimelineEvent['kind'],
  offsetMs: number,
  name: string,
  detail: string | null = null
): SessionTimelineEvent => ({
  kind,
  name,
  timestamp: at(offsetMs),
  offsetMs,
  page: '/',
  detail,
  clickCount: null,
  stacktrace: null,
  traceId: null,
  spanId: null,
});

const colors = new Map([
  ['/', '#111111'],
  ['/cart', '#222222'],
  [UNKNOWN_PAGE, '#333333'],
]);

describe('toReplayMarkers', () => {
  it('makes a page change of each visit, in the colour of its page', () => {
    expect(toReplayMarkers([visit('/', 0), visit('/cart', 30_000)], [], colors)).toEqual([
      { id: 'visit-0', kind: 'navigation', timestamp: START, label: '/', color: '#111111' },
      {
        id: 'visit-1',
        kind: 'navigation',
        timestamp: START + 30_000,
        label: '/cart',
        color: '#222222',
      },
    ]);
  });

  it('gives a visit with no page the colour and label of unknown pages', () => {
    const [marker] = toReplayMarkers([visit(null, 0)], [], colors);

    expect(marker).toMatchObject({ label: UNKNOWN_PAGE, color: '#333333' });
  });

  it('makes errors and clicks of the timeline, labelled by their detail', () => {
    const markers = toReplayMarkers(
      [],
      [
        event('error', 1_000, 'TypeError', 'cart is undefined'),
        event('click', 2_000, 'browser.user_action.click', 'button#add'),
      ],
      colors
    );

    expect(markers).toEqual([
      { id: 'error-0', kind: 'error', timestamp: START + 1_000, label: 'cart is undefined' },
      { id: 'click-1', kind: 'click', timestamp: START + 2_000, label: 'button#add' },
    ]);
  });

  it('labels an error with no detail by its name, and a click with no detail as a click rather than by its event name', () => {
    const markers = toReplayMarkers(
      [],
      [event('error', 1_000, 'TypeError'), event('click', 2_000, 'browser.user_action.click')],
      colors
    );

    expect(markers.map(({ label }) => label)).toEqual(['TypeError', 'Click']);
  });

  it('gives every marker its own id when the errors and the clicks of a session come together', () => {
    const markers = toReplayMarkers(
      [visit('/', 0)],
      [
        event('error', 1_000, 'TypeError', 'cart is undefined'),
        event('error', 5_000, 'RangeError'),
        event('click', 2_000, 'click', 'button#add'),
        event('click', 3_000, 'click', '#pay'),
      ],
      colors
    );

    expect(markers.map(({ id }) => id)).toEqual([
      'visit-0',
      'error-0',
      'error-1',
      'click-2',
      'click-3',
    ]);
    expect(new Set(markers.map(({ id }) => id)).size).toBe(markers.length);
    expect(markers.filter(({ kind }) => kind === 'click').map(({ label }) => label)).toEqual([
      'button#add',
      '#pay',
    ]);
  });

  it('leaves out the events the seekbar has no marker for', () => {
    const markers = toReplayMarkers(
      [],
      [
        event('page_view', 0, 'documentLoad'),
        event('web_vital', 1_000, 'INP'),
        event('frustration', 2_000, 'rage_click'),
      ],
      colors
    );

    expect(markers).toEqual([]);
  });

  it('leaves out what has no valid timestamp', () => {
    const markers = toReplayMarkers(
      [{ ...visit('/', 0), startTime: 'yesterday' }],
      [{ ...event('error', 0, 'TypeError'), timestamp: 'later' }],
      colors
    );

    expect(markers).toEqual([]);
  });
});
