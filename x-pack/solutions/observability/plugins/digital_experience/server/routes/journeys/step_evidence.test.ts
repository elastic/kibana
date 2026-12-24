/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import {
  EVENT_DEAD_CLICK,
  EVENT_EXCEPTION,
  EVENT_RAGE_CLICK,
  EVENT_WEB_VITAL,
} from '../../../common/otel_data';
import type { StepVisit } from './build_journey';
import {
  FAILED_REQUEST_EVENT,
  isSessionReadOf,
  requestPathOf,
  STEP_EVIDENCE_ROWS,
  stepEvidenceQuery,
  toStepEvidence,
  type StepEvidenceRow,
} from './step_evidence';

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const minute = (count: number) => T0 + count * 60_000;

const row = (
  session: string,
  at: number,
  event: string,
  fields: Partial<StepEvidenceRow> = {}
): StepEvidenceRow => ({
  session,
  '@timestamp': new Date(at).toISOString(),
  step: 'page:/checkout',
  event,
  error_type: null,
  error_message: null,
  selector: null,
  vital: null,
  vital_value: null,
  ...fields,
});

const PAGE = 'page:/checkout';

const visits: StepVisit[] = [
  { session: 'a', step: PAGE, page: PAGE, at: minute(1), until: minute(5) },
  { session: 'b', step: PAGE, page: PAGE, at: minute(1) },
  { session: 'c', step: PAGE, page: PAGE, at: minute(1), until: minute(2) },
];

describe('toStepEvidence', () => {
  it('counts what happened during each visit, on its page, until the session went on', () => {
    const { evidence, troubledSessions, errorSessions, frustratedSessions } = toStepEvidence(
      visits,
      [
        row('a', minute(2), EVENT_EXCEPTION, {
          error_type: 'TypeError',
          error_message: 'x is undefined',
        }),
        row('a', minute(3), EVENT_EXCEPTION, {
          error_type: 'TypeError',
          error_message: 'x is undefined',
        }),
        // After `a` went on to its next step.
        row('a', minute(6), EVENT_EXCEPTION, { error_type: 'Error', error_message: 'later' }),
        // Before `b` got to the step, and on another page after it.
        row('b', minute(0), EVENT_RAGE_CLICK, { selector: '#buy' }),
        row('b', minute(3), EVENT_RAGE_CLICK, { selector: '#buy', step: 'page:/home' }),
        row('b', minute(3), EVENT_DEAD_CLICK, { selector: '#apply' }),
        row('c', minute(1), EVENT_WEB_VITAL, { vital: 'lcp', vital_value: 5000 }),
        row('a', minute(1), EVENT_WEB_VITAL, { vital: 'lcp', vital_value: 1000 }),
        row('a', minute(1), EVENT_WEB_VITAL, { vital: 'inp', vital_value: 120 }),
      ]
    );

    expect(evidence).toEqual({
      sessions: 3,
      jsErrorSessions: 1,
      topErrors: [{ type: 'TypeError', message: 'x is undefined', sessions: 1, sessionIds: ['a'] }],
      failedRequestSessions: 0,
      topFailedRequests: [],
      frustratedSessions: 1,
      rageClicks: 0,
      deadClicks: 1,
      errorClicks: 0,
      topTargets: [{ selector: '#apply', sessions: 1, sessionIds: ['b'] }],
      lcpP75Ms: 5000,
      inpP75Ms: 120,
      lcpSessions: 2,
      poorLcpSessions: 1,
    });
    expect([...troubledSessions].sort()).toEqual(['a', 'b']);
    expect([...errorSessions]).toEqual(['a']);
    expect([...frustratedSessions]).toEqual(['b']);
  });

  it('counts an event without a page only when the end of the visit is known', () => {
    const { evidence } = toStepEvidence(visits, [
      row('a', minute(2), EVENT_EXCEPTION, { step: null }),
      row('b', minute(2), EVENT_EXCEPTION, { step: null }),
    ]);

    expect(evidence.jsErrorSessions).toBe(1);
  });

  it('leaves out the sessions a capped read did not hold in full', () => {
    const capped = [
      row('a', minute(2), EVENT_EXCEPTION),
      // `b` fills the read, so some of its events, and all of `c`'s, were left out.
      ...Array.from({ length: STEP_EVIDENCE_ROWS - 1 }, () =>
        row('b', minute(2), EVENT_WEB_VITAL, { vital: 'lcp', vital_value: 1000 })
      ),
    ];

    const { evidence } = toStepEvidence(visits, capped);

    expect(evidence.sessions).toBe(1);
    expect(evidence.jsErrorSessions).toBe(1);
    expect(evidence.lcpSessions).toBe(0);
  });

  it("counts a page load's own errors and LCP from when its page started loading", () => {
    const loadingAt = minute(1.5);
    const { evidence } = toStepEvidence(
      [
        {
          session: 'a',
          step: PAGE,
          page: PAGE,
          at: minute(2),
          until: minute(5),
          loadingSince: minute(1),
        },
        // A route change starts when it was logged.
        { session: 'b', step: PAGE, page: PAGE, at: minute(2), until: minute(5) },
      ],
      [
        row('a', loadingAt, EVENT_EXCEPTION, { error_type: 'Error', error_message: 'on load' }),
        row('a', loadingAt, EVENT_WEB_VITAL, { vital: 'lcp', vital_value: 900 }),
        // On the page before it, and before the step before it.
        row('a', loadingAt, EVENT_RAGE_CLICK, { step: 'page:/home', selector: '#go' }),
        row('a', minute(0.5), EVENT_EXCEPTION, { error_type: 'Error', error_message: 'earlier' }),
        row('b', loadingAt, EVENT_EXCEPTION, { error_type: 'Error', error_message: 'on load' }),
      ]
    );

    expect(evidence.topErrors).toEqual([
      { type: 'Error', message: 'on load', sessions: 1, sessionIds: ['a'] },
    ]);
    expect(evidence.lcpP75Ms).toBe(900);
    expect(evidence.lcpSessions).toBe(1);
    expect(evidence.frustratedSessions).toBe(0);
  });
});

describe('toStepEvidence of failed requests', () => {
  const request = (session: string, at: number, url: string, status: number | null) =>
    row(session, at, FAILED_REQUEST_EVENT, {
      step: null,
      request_method: 'POST',
      request_url: url,
      request_status: status,
    });

  it('ranks the failed endpoints by sessions, an id in the path as one, the most frequent status first', () => {
    const { evidence, failedRequestSessions } = toStepEvidence(visits, [
      request('a', minute(2), 'https://shop.test/api/orders/ord-17?x=1', 502),
      request('a', minute(3), 'https://shop.test/api/orders/ord-18', 503),
      request('a', minute(4), 'https://shop.test/api/orders/ord-19', 503),
      request('c', minute(1.5), 'https://shop.test/api/cart', null),
      // `b` has no next step and did not end: a request without a page can't be placed.
      request('b', minute(2), 'https://shop.test/api/cart', 500),
    ]);

    expect(evidence.failedRequestSessions).toBe(2);
    expect([...failedRequestSessions]).toEqual(['a', 'c']);
    expect(evidence.topFailedRequests).toEqual([
      {
        method: 'POST',
        path: '/api/orders/{id}',
        statuses: [503, 502],
        sessions: 1,
        sessionIds: ['a'],
      },
      { method: 'POST', path: '/api/cart', statuses: [null], sessions: 1, sessionIds: ['c'] },
    ]);
  });

  it("places a request without a page on a session's last step, after which the session ended", () => {
    const { evidence } = toStepEvidence(
      [{ session: 'b', step: PAGE, page: PAGE, at: minute(1), ended: true }],
      [request('b', minute(9), 'https://shop.test/api/pay', 500)]
    );

    expect(evidence.failedRequestSessions).toBe(1);
  });
});

describe('requestPathOf', () => {
  it('keeps the path of a URL, an id-like segment as {id}', () => {
    expect(requestPathOf('https://shop.test/api/products/trail-running-shoes?q=1#x')).toBe(
      '/api/products/trail-running-shoes'
    );
    expect(requestPathOf('https://shop.test/api/orders/ord-10463')).toBe('/api/orders/{id}');
    expect(requestPathOf('/api/users/5f2b9c1e8a7d6b4c3e2f1a0b/cart')).toBe('/api/users/{id}/cart');
    expect(requestPathOf(null)).toBeNull();
  });
});

describe('isSessionReadOf', () => {
  it('holds every session when the read was not capped', () => {
    expect(isSessionReadOf([row('b', minute(1), EVENT_EXCEPTION)])('z')).toBe(true);
  });

  it('holds the sessions before the last one of a capped read, by the bytes of their ids', () => {
    const isRead = isSessionReadOf(
      Array.from({ length: STEP_EVIDENCE_ROWS }, () => row('｡', minute(1), EVENT_EXCEPTION))
    );

    expect(isRead('a')).toBe(true);
    expect(isRead('｡')).toBe(false);
    // Before U+FF61 in UTF-16, as JavaScript compares strings, but after it in UTF-8, as ES|QL does.
    expect(isRead('\u{1f600}')).toBe(false);
  });
});

describe('toStepEvidence of a click', () => {
  it('counts what happened after the click, on the page it was on, until the next step', () => {
    const { evidence } = toStepEvidence(
      [{ session: 'a', step: 'click:#pay', page: PAGE, at: minute(1), until: minute(3) }],
      [
        row('a', minute(2), EVENT_EXCEPTION, { error_type: 'Error', error_message: '422' }),
        row('a', minute(2), EVENT_EXCEPTION, { step: 'page:/home', error_type: 'Error' }),
      ]
    );

    expect(evidence.topErrors).toEqual([
      { type: 'Error', message: '422', sessions: 1, sessionIds: ['a'] },
    ]);
  });
});

describe('stepEvidenceQuery', () => {
  it('reads the errors, frustration signals, LCPs and INPs of the sessions of the application', () => {
    const { query } = stepEvidenceQuery({
      serviceName: 'shop',
      indices: LOCAL_INDICES,
      sessionIds: ['a', 'b"c'],
    }).toRequest();

    expect(query).toContain('resource.attributes.service.name == "shop"');
    expect(query).toContain('attributes.session.id IN ("a", "b\\"c")');
    expect(query).toContain(
      `event_name IN ("${EVENT_EXCEPTION}", "elastic.frustration.rage_click", "elastic.frustration.dead_click", "elastic.frustration.error_click", "${EVENT_WEB_VITAL}")`
    );
    expect(query).toContain('vital IN ("lcp", "inp")');
    expect(query).toContain('step = CONCAT("page:", page)');
    expect(query).toContain('SORT session ASC, @timestamp ASC');
  });

  it('reads the failed requests too, from the traces, on a page only by its route', () => {
    const { query } = stepEvidenceQuery({
      serviceName: 'shop',
      indices: LOCAL_INDICES,
      sessionIds: ['a'],
    }).toRequest();

    expect(query).toMatch(/FROM logs-\*\.otel-\*[^|]*traces-\*\.otel-\*/);
    expect(query).toContain(
      'kind == "Client" AND http.request.method IS NOT NULL AND (TO_LONG(http.response.status_code) >= 400 OR status.code == "Error")'
    );
    expect(query).toContain(`CASE(is_request, "${FAILED_REQUEST_EVENT}"`);
    expect(query).toMatch(
      /is_request, CASE\(page_route IS NOT NULL AND page_route != "", CONCAT\("page:", page_route\), NULL\)/
    );
  });
});
