/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionRequest, SessionTimelineEvent } from '../../../../common/sessions';
import {
  ACTIVITY_KINDS,
  IDLE_GAP_MS,
  axisPercent,
  layoutAxis,
  REPEATED_REQUESTS_MIN,
  buildVisitActivity,
  findIssueTargets,
  displayUrl,
  formatElapsed,
  frustrationLabelOf,
  requestFamilyOf,
  type ActivityFilters,
} from './visit_activity';

const START_MS = Date.parse('2026-10-20T10:00:00.000Z');
const at = (offsetMs: number) => new Date(START_MS + offsetMs).toISOString();

const request = (
  url: string,
  offsetMs: number,
  overrides: Partial<SessionRequest> = {}
): SessionRequest => ({
  url,
  initiatorType: 'script',
  method: null,
  statusCode: null,
  failed: false,
  startTime: at(offsetMs),
  durationMs: 100,
  phases: null,
  timingWithheld: false,
  cached: false,
  transferSize: null,
  decodedBodySize: null,
  renderBlocking: false,
  protocol: null,
  traceId: null,
  spanId: null,
  visitIndex: 0,
  ...overrides,
});

const event = (
  kind: SessionTimelineEvent['kind'],
  offsetMs: number,
  detail: string | null = null
): SessionTimelineEvent => ({
  kind,
  name: kind,
  timestamp: at(offsetMs),
  offsetMs,
  page: null,
  detail,
  clickCount: null,
  stacktrace: null,
  traceId: null,
  spanId: null,
});

const ALL: ActivityFilters = { kinds: new Set(ACTIVITY_KINDS), search: '' };
const SOFT_VISIT = { startTime: at(0), load: null };

describe('buildVisitActivity', () => {
  it('puts requests and events in time order, a click before the requests it fires', () => {
    const activity = buildVisitActivity(
      SOFT_VISIT,
      [event('page_view', 0), event('click', 500, 'button.buy')],
      [request('/app.js', 50), request('/api/buy', 500, { initiatorType: 'fetch' })],
      ALL
    );

    expect(
      activity.rows.map((row) =>
        row.type === 'event' ? row.event.kind : row.type === 'request' ? row.request.url : row.type
      )
    ).toEqual(['page_view', '/app.js', 'click', '/api/buy']);
    expect(activity.originMs).toBe(START_MS);
    expect(activity.segments).toEqual([
      { startMs: 0, endMs: 600, startPercent: 0, endPercent: 100, compressed: false },
    ]);
  });

  it('keeps the axis origin when a search leaves out the rows before it', () => {
    // The document request is reported before the page view, as the instrumentation emits them.
    const events = [event('page_view', 0), event('click', 800, 'button.buy')];
    const requests = [
      request('/', -40, { initiatorType: 'navigation' }),
      request('/api/buy', 900, { initiatorType: 'fetch' }),
    ];

    const all = buildVisitActivity(SOFT_VISIT, events, requests, ALL);
    const searched = buildVisitActivity(SOFT_VISIT, events, requests, {
      ...ALL,
      search: 'api/buy',
    });

    expect(all.originMs).toBe(START_MS - 40);
    expect(searched.rows).toHaveLength(1);
    expect(searched.originMs).toBe(START_MS - 40);
  });

  it('counts a page load from its navigation start, with its milestones', () => {
    const activity = buildVisitActivity(
      {
        startTime: at(200),
        load: {
          navigationStart: at(0),
          responseStartMs: 150,
          domContentLoadedMs: 900,
          loadMs: 1_500,
        },
      },
      [],
      [request('/', 5, { initiatorType: 'navigation', durationMs: 300 })],
      ALL
    );

    expect(activity.originMs).toBe(START_MS);
    expect(activity.segments.at(-1)?.endMs).toBe(1_500);
    expect(activity.milestones.map(({ id, offsetMs }) => [id, offsetMs])).toEqual([
      ['first_byte', 150],
      ['dom_content_loaded', 900],
      ['load', 1_500],
    ]);
  });

  it(`folds ${REPEATED_REQUESTS_MIN} or more of the same request in a row, whatever their query`, () => {
    const polls = Array.from({ length: REPEATED_REQUESTS_MIN }, (_, index) =>
      request(`/api/poll?n=${index}`, 1_000 * index, { initiatorType: 'fetch', method: 'GET' })
    );
    const activity = buildVisitActivity(
      SOFT_VISIT,
      [event('click', 10_000)],
      [...polls, request('/api/poll?n=9', 11_000, { initiatorType: 'fetch', method: 'GET' })],
      ALL
    );

    expect(activity.rows.map(({ type }) => type)).toEqual([
      'repeated_requests',
      'event',
      // A click breaks the run, so the poll after it stays on its own.
      'request',
    ]);
    const [folded] = activity.rows;
    expect(folded.type === 'repeated_requests' && folded.requests).toHaveLength(
      REPEATED_REQUESTS_MIN
    );
    expect([folded.startMs - START_MS, folded.endMs - START_MS]).toEqual([0, 3_100]);
  });

  it('keeps fewer repeats as separate rows', () => {
    const activity = buildVisitActivity(
      SOFT_VISIT,
      [],
      Array.from({ length: REPEATED_REQUESTS_MIN - 1 }, (_, index) =>
        request('/api/poll', 100 * index)
      ),
      ALL
    );

    expect(activity.rows.every(({ type }) => type === 'request')).toBe(true);
  });

  it('filters by kind and by text, keeping page views only without a search', () => {
    const events = [event('page_view', 0), event('click', 100, 'a.help'), event('error', 200)];
    const requests = [request('/help.js', 50)];

    const onlyClicks = buildVisitActivity(SOFT_VISIT, events, requests, {
      kinds: new Set(['click']),
      search: '',
    });
    expect(onlyClicks.rows.map(({ type }) => type)).toEqual(['event', 'event']);

    const searched = buildVisitActivity(SOFT_VISIT, events, requests, { ...ALL, search: ' HELP ' });
    expect(
      searched.rows.map((row) =>
        row.type === 'request' ? row.request.url : row.type === 'event' ? row.event.detail : null
      )
    ).toEqual(['/help.js', 'a.help']);
  });

  it('filters frustration by its own kind', () => {
    const events = [event('click', 100, '#pay'), event('frustration', 200, '#pay')];

    const onlyFrustration = buildVisitActivity(SOFT_VISIT, events, [], {
      kinds: new Set(['frustration']),
      search: '',
    });
    expect(onlyFrustration.rows.map((row) => row.type === 'event' && row.event.kind)).toEqual([
      'frustration',
    ]);
    const withoutFrustration = buildVisitActivity(SOFT_VISIT, events, [], {
      kinds: new Set(['click']),
      search: '',
    });
    expect(withoutFrustration.rows).toHaveLength(1);
  });

  it('finds an error click by the exception it names', () => {
    const errorClick: SessionTimelineEvent = {
      ...event('frustration', 200, '#pay'),
      exception: { type: 'TypeError', message: 'cart is undefined', stacktrace: null },
    };
    const events = [event('frustration', 100, '#pay'), errorClick];

    const searched = buildVisitActivity(SOFT_VISIT, events, [], { ...ALL, search: 'Cart is' });
    expect(searched.rows.map((row) => row.type === 'event' && row.event)).toEqual([errorClick]);
    expect(
      buildVisitActivity(SOFT_VISIT, events, [], { ...ALL, search: 'typeerror' }).rows
    ).toHaveLength(1);
  });

  it('has an empty but drawable axis without rows', () => {
    const activity = buildVisitActivity(SOFT_VISIT, [], [], ALL);
    expect(activity).toEqual({
      originMs: START_MS,
      segments: [{ startMs: 0, endMs: 1, startPercent: 0, endPercent: 100, compressed: false }],
      rows: [],
      milestones: [],
    });
  });
});

describe('buildVisitActivity keys and milestones', () => {
  it('keeps a row’s key when a filter drops the rows before it', () => {
    const requests = [request('/a.js', 100), request('/b.js', 200), request('/c.js', 300)];
    const all = buildVisitActivity(SOFT_VISIT, [], requests, ALL);
    const searched = buildVisitActivity(SOFT_VISIT, [], requests, { ...ALL, search: 'c.js' });

    const keyOf = (rows: typeof all.rows, url: string) =>
      rows.find((row) => row.type === 'request' && row.request.url === url)?.key;
    expect(keyOf(searched.rows, '/c.js')).toBeDefined();
    expect(keyOf(searched.rows, '/c.js')).toBe(keyOf(all.rows, '/c.js'));
  });

  it('keeps the keys of exact repeats apart', () => {
    const { rows } = buildVisitActivity(
      SOFT_VISIT,
      [],
      [request('/a.js', 100), request('/a.js', 100)],
      ALL
    );
    expect(new Set(rows.map(({ key }) => key)).size).toBe(2);
  });

  it('prints each milestone as measured, wherever the axis starts', () => {
    const activity = buildVisitActivity(
      {
        startTime: at(0),
        load: {
          navigationStart: at(300),
          responseStartMs: 200,
          domContentLoadedMs: 900,
          loadMs: 1_500,
        },
      },
      // Reported before the page load's estimated start, so that the axis starts 300 ms earlier.
      [event('page_view', 0)],
      [],
      ALL
    );

    expect(activity.originMs).toBe(START_MS);
    expect(activity.milestones.map(({ id, offsetMs, valueMs }) => [id, offsetMs, valueMs])).toEqual(
      [
        ['first_byte', 500, 200],
        ['dom_content_loaded', 1_200, 900],
        ['load', 1_800, 1_500],
      ]
    );
  });
});

describe('frustrationLabelOf', () => {
  const frustration = (name: string, clickCount: number | null = null) => ({
    ...event('frustration', 0, '#pay'),
    name,
    clickCount,
  });

  it.each([
    ['elastic.frustration.rage_click', 5, 'Rage click (5 clicks)'],
    ['elastic.frustration.rage_click', 1, 'Rage click (1 click)'],
    ['elastic.frustration.rage_click', null, 'Rage click'],
    ['elastic.frustration.rage_click', 0, 'Rage click'],
    ['elastic.frustration.dead_click', null, 'Dead click'],
    ['elastic.frustration.dead_click', 3, 'Dead click'],
    ['elastic.frustration.error_click', null, 'Error click'],
    ['elastic.frustration.something_new', null, 'Frustration'],
  ])('labels %s (%s clicks) as "%s"', (name, clickCount, label) => {
    expect(frustrationLabelOf(frustration(name, clickCount))).toBe(label);
  });
});

describe('displayUrl', () => {
  const ORIGIN = 'https://a.com';

  it.each([
    ['https://a.com/api/cart', '/api/cart'],
    ['https://a.com', '/'],
    ['https://a.com?x=1', '/?x=1'],
    ['https://a.com#top', '/#top'],
    ['https://cdn.b.net/x.js', 'cdn.b.net/x.js'],
    // Starts with the page's origin without being on it.
    ['https://a.com:8443/api', 'a.com:8443/api'],
    ['https://a.com.cdn.net/x.js', 'a.com.cdn.net/x.js'],
  ])('shows %s as %s on a page of %s', (url, expected) => {
    expect(displayUrl(url, ORIGIN)).toBe(expected);
  });

  it('drops only the scheme when the page has no origin', () => {
    expect(displayUrl('https://a.com/x', null)).toBe('a.com/x');
  });
});

describe('layoutAxis', () => {
  it('shortens an idle stretch, so that a page load and a later click both get width', () => {
    const segments = layoutAxis([
      [0, 1_000],
      [20_000, 20_000],
    ]);

    expect(segments.map(({ startMs, endMs, compressed }) => [startMs, endMs, compressed])).toEqual([
      [0, 1_000, false],
      [1_000, 20_000, true],
      [20_000, 20_001, false],
    ]);
    // The idle 19s take 4% of the width, the page load nearly all the rest.
    expect(segments[1].endPercent - segments[1].startPercent).toBe(4);
    expect(axisPercent(segments, 500)).toBeCloseTo(47.95, 1);
    expect(axisPercent(segments, 10_500)).toBeCloseTo(97.9, 1);
    expect(axisPercent(segments, 20_000)).toBeCloseTo(99.9, 1);
    expect(axisPercent(segments, 99_000)).toBe(100);
  });

  it(`keeps activity less than ${IDLE_GAP_MS} ms apart on one linear stretch`, () => {
    expect(
      layoutAxis([
        [200, 400],
        [1_300, 1_500],
      ])
    ).toEqual([{ startMs: 0, endMs: 1_500, startPercent: 0, endPercent: 100, compressed: false }]);
  });
});

describe('requestFamilyOf', () => {
  it.each([
    ['navigation', '/', 'document'],
    ['link', '/app.css', 'stylesheet'],
    ['css', '/fonts/inter.woff2?v=3', 'font'],
    ['img', '/hero.png', 'image'],
    ['xmlhttprequest', '/api', 'api'],
    ['something-new', '/x', 'other'],
  ])('maps %s %s to %s', (initiatorType, url, family) => {
    expect(requestFamilyOf(request(url, 0, { initiatorType }))).toBe(family);
  });
});

describe('formatElapsed', () => {
  it.each([
    [0, '0 ms'],
    [850.4, '850 ms'],
    [1_234, '1.23 s'],
    [12_345, '12.35 s'],
    [125_000, '2:05'],
  ])('formats %d ms as %s', (milliseconds, expected) => {
    expect(formatElapsed(milliseconds)).toBe(expected);
  });
});

describe('findIssueTargets', () => {
  const poll = (offsetMs: number, failed = false) =>
    request('/api/poll', offsetMs, { initiatorType: 'fetch', failed });
  const requests = [
    request('/api/a', 100, { initiatorType: 'fetch', failed: true }),
    request('/app.js', 150),
    // A run of repeated requests folds into one row, with a failed one in it.
    ...Array.from({ length: REPEATED_REQUESTS_MIN }, (_, index) =>
      poll(2_000 + index * 100, index === 1 || index === 3)
    ),
    request('/api/b', 5_000, { initiatorType: 'fetch', failed: true }),
  ];
  const events = [
    event('click', 90, 'button.buy'),
    event('error', 120, 'x is undefined'),
    event('frustration', 3_000, 'rage'),
    event('frustration', 6_000, 'dead'),
  ];
  const { rows } = buildVisitActivity(SOFT_VISIT, events, requests, ALL);

  it('lists each failed request in time order, and each failed one of a repeated run', () => {
    const targets = findIssueTargets(rows, 'failed');

    expect(targets).toHaveLength(4);
    const indexes = targets.map(({ index }) => index);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    expect(targets.map(({ innerIndex }) => innerIndex)).toEqual([undefined, 1, 3, undefined]);
    expect(targets[1].key).toBe(targets[2].key);
  });

  it('lists the errors and the frustration signals', () => {
    expect(findIssueTargets(rows, 'error')).toHaveLength(1);
    expect(findIssueTargets(rows, 'frustration')).toHaveLength(2);
  });

  it('lists nothing for a page without the issue', () => {
    const quiet = buildVisitActivity(SOFT_VISIT, [event('click', 90)], [request('/a.js', 50)], ALL);

    expect(findIssueTargets(quiet.rows, 'failed')).toEqual([]);
    expect(findIssueTargets(quiet.rows, 'frustration')).toEqual([]);
  });
});
