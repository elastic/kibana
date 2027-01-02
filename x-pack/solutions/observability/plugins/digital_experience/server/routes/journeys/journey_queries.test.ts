/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, toSources } from '../../../common/indices';
import { JOURNEY_MAX_SESSION_EVENTS, JOURNEY_MAX_SESSIONS } from '../../../common/journeys';
import {
  decodeStepEvent,
  encodeStepEvent,
  journeyPickQuery,
  journeyQuery,
  journeySessionsQuery,
  journeyStepsQuery,
  routelessPageViewsQuery,
  stepDetailsQuery,
} from './journey_queries';

const indices = LOCAL_INDICES;

const queryOf = (query: ReturnType<typeof journeyQuery>) => query.toRequest().query;

describe('journeyQuery', () => {
  it('reads the page events of the application, each as a step named as Top pages names it', () => {
    const query = queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' }));

    expect(query).toContain(`FROM ${toSources(indices.telemetryLogs).join(', ')}`);
    expect(query).toContain('resource.attributes.service.name == "shop"');
    expect(query).toContain('event_name IN ("browser.navigation")');
    expect(query).toContain('attributes.session.id IS NOT NULL');
    expect(query).toMatch(/page_route IS NOT NULL AND page_route != "", page_route/);
    expect(query).toContain('step = CONCAT("page:", page)');
    expect(query).toMatch(/SET unmapped_fields\s*=\s*"nullify"/i);
  });

  it('keeps the sessions of a length, counted over all their steps before the anchor cuts them', () => {
    const query = queryOf(
      journeyQuery({
        serviceName: 'shop',
        indices,
        direction: 'startsWith',
        anchor: { type: 'page', key: '/cart' },
        sessionSteps: { min: 3, max: 5 },
      })
    );
    const length = query.indexOf('INLINE STATS session_steps = COUNT(*) BY session');

    expect(length).toBeGreaterThan(-1);
    expect(query).toContain('WHERE session_steps >= 3 AND session_steps <= 5');
    expect(length).toBeLessThan(query.indexOf('anchor_at'));
    expect(
      queryOf(
        journeyQuery({
          serviceName: 'shop',
          indices,
          direction: 'startsWith',
          sessionSteps: { max: 2 },
        })
      )
    ).toContain('WHERE session_steps <= 2');
    expect(
      queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' }))
    ).not.toContain('session_steps');
  });

  it('marks the page loads, not the in-app route changes', () => {
    const query = queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' }));

    expect(query).toContain(
      'page_load = CASE(TO_STRING(attributes.browser.navigation.same_document) == "false", "load", "")'
    );
  });

  it('keeps each session from its first time at the anchor for a journey that starts with it', () => {
    const query = queryOf(
      journeyQuery({
        serviceName: 'shop',
        indices,
        direction: 'startsWith',
        anchor: { type: 'page', key: '/cart "x"' },
      })
    );

    expect(query).toContain(
      'INLINE STATS anchor_at = MIN(@timestamp) WHERE step == "page:/cart \\"x\\"" BY session'
    );
    expect(query).toContain('WHERE @timestamp >= anchor_at');
    expect(query).toContain(
      `step_events = TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, "asc", step_event), events = COUNT(*) BY session`
    );
  });

  it('keeps each session up to its last time at the anchor, read back, for one that ends with it', () => {
    const query = queryOf(
      journeyQuery({
        serviceName: 'shop',
        indices,
        direction: 'endsWith',
        anchor: { type: 'page', key: '/cart' },
      })
    );

    expect(query).toContain('anchor_at = MAX(@timestamp) WHERE step == "page:/cart" BY session');
    expect(query).toContain('WHERE @timestamp <= anchor_at');
    expect(query).toContain(`TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, "desc", step_event)`);
  });

  it('reads every session from its entry, or back from its exit, without an anchor', () => {
    const entries = queryOf(
      journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' })
    );
    const exits = queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'endsWith' }));

    expect(entries).not.toContain('anchor_at');
    expect(entries).toContain('"asc", step_event)');
    expect(exits).toContain('"desc", step_event)');
  });

  it('counts every matching session and keeps a sample of them by the hash of their ids', () => {
    const query = queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' }));

    expect(query).toContain('INLINE STATS matching_sessions = COUNT(*)');
    expect(query).toMatch(/EVAL sample_key = MD5\(session\)\s*\| SORT sample_key/);
    expect(query).toContain(`LIMIT ${JOURNEY_MAX_SESSIONS}`);
    expect(query).toContain('KEEP session, step_events, events, matching_sessions');
  });

  it('reads only a slice of the sessions by their ids, in the first condition, when given one', () => {
    const sliced = queryOf(
      journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith', sessionsBelow: '100' })
    );
    const [, firstWhere] = sliced.match(/\| WHERE ([^|]*)/) ?? [];

    expect(firstWhere).toContain('attributes.session.id < "100"');
    expect(
      queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' }))
    ).not.toContain('attributes.session.id <');
  });

  it('narrows the events by the selected filters', () => {
    const query = queryOf(
      journeyQuery({
        serviceName: 'shop',
        indices,
        direction: 'startsWith',
        filters: { browser: [{ value: 'Chrome', exclude: false }] },
      })
    );

    expect(query).toMatch(/EVAL filter_browser = COALESCE\(/);
    expect(query).toContain('filter_browser IN ("Chrome")');
  });
});

describe('step events', () => {
  const stepsOf = (options: Partial<Parameters<typeof journeyQuery>[0]> = {}) =>
    queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith', ...options }));

  it('reads actions as steps by their name, and each step with the page it is on', () => {
    const query = stepsOf();

    expect(query).toContain('event_name LIKE "action.*"');
    expect(query).toContain(
      'STARTS_WITH(event, "action."), CONCAT("action:", SUBSTRING(event, 8))'
    );
    expect(query).toContain('page_step = COALESCE(step, "")');
    expect(query).not.toContain('browser.user_action.click" AND');
  });

  it('reads clicks with a selector as steps when asked to', () => {
    expect(stepsOf({ includeClicks: true })).toContain(
      'OR event_name == "browser.user_action.click" AND attributes.browser.css_selector IS NOT NULL)'
    );
  });

  it("reads the anchor's clicks only for a click anchor without the other clicks", () => {
    const query = stepsOf({ anchor: { type: 'click', key: '#buy' } });

    expect(query).toContain(
      'OR event_name == "browser.user_action.click" AND attributes.browser.css_selector == "#buy")'
    );
    expect(query).toContain('WHERE step == "click:#buy"');
  });
});

describe('stepDetailsQuery', () => {
  it("reads the element, data-otel-action name and page of the click and action steps' events", () => {
    const query = queryOf(
      stepDetailsQuery({
        serviceName: 'shop',
        indices,
        steps: [
          { type: 'click', key: '#buy' },
          { type: 'action', key: 'cart.add' },
        ],
      })
    );

    expect(query).toContain(
      'event_name == "browser.user_action.click" AND (attributes.browser.css_selector IN ("#buy"))'
    );
    expect(query).toContain('event_name IN ("action.cart.add")');
    expect(query).toMatch(
      /STATS events = COUNT\(\*\) BY step, tag = TO_LOWER\(TO_STRING\(attributes\.browser\.tag_name\)\), name, name_source, page/
    );
  });

  it("names a click by EDOT Browser's name and its source, or else by its data-otel-action", () => {
    const query = queryOf(
      stepDetailsQuery({
        serviceName: 'shop',
        indices,
        steps: [{ type: 'click', key: '#buy' }],
      })
    );

    expect(query).toContain(
      'user_action_name = TRIM(TO_STRING(attributes.browser.user_action.name))'
    );
    expect(query).toContain(
      'element_action = TRIM(TO_STRING(attributes.browser.element.attributes.action))'
    );
    expect(query).toContain(
      'named_by_user_action, TO_STRING(attributes.browser.user_action.name_source)'
    );
    expect(query).toContain('named_by_attribute, "attribute"');
  });

  it('treats a blank name as none, so that the next source names the click', () => {
    const query = queryOf(
      stepDetailsQuery({ serviceName: 'shop', indices, steps: [{ type: 'click', key: '#buy' }] })
    );

    expect(query).toContain(
      'named_by_user_action = (user_action_name IS NOT NULL AND user_action_name != "")'
    );
    expect(query).toContain(
      'named_by_attribute = (element_action IS NOT NULL AND element_action != "")'
    );
  });

  it("keeps each step's most frequent combination, the ties broken by their values", () => {
    const query = queryOf(
      stepDetailsQuery({ serviceName: 'shop', indices, steps: [{ type: 'click', key: '#buy' }] })
    );

    expect(query).toContain('INLINE STATS named_combinations = COUNT(name) BY step');
    expect(query).toContain('WHERE name IS NOT NULL OR named_combinations == 0');
    expect(query).toContain('INLINE STATS top_events = MAX(events) BY step');
    expect(query).toContain('WHERE events == top_events');
    expect(query).toContain('SORT step ASC, name ASC, name_source ASC, tag ASC, page ASC');
  });

  it('reads the events that the Overview filters select', () => {
    const query = queryOf(
      stepDetailsQuery({
        serviceName: 'shop',
        indices,
        steps: [{ type: 'click', key: '#buy' }],
        filters: { browser: [{ value: 'Chrome', exclude: false }] },
      })
    );

    expect(query).toContain('"Chrome"');
  });
});

describe('journeyStepsQuery', () => {
  it('counts the sessions of each step, the most first', () => {
    const query = queryOf(journeyStepsQuery({ serviceName: 'shop', indices }));

    expect(query).toContain('STATS sessions = COUNT_DISTINCT(session) BY step');
    expect(query).toContain('SORT sessions DESC, step ASC');
    expect(query).toContain('LIMIT 100');
    expect(query).not.toContain('attributes.session.id <');
  });

  it('ranks only the steps of one kind, as many as asked, when given them', () => {
    const query = queryOf(
      journeyStepsQuery({ serviceName: 'shop', indices, type: 'click', limit: 5 })
    );

    expect(query).toContain('LIMIT 5');
    expect(query).toContain('CONCAT("click:"');
    expect(query).not.toContain('action:');
  });

  it("reads only the events of the kind, by their event name, and no page's URL for a click or action", () => {
    const click = queryOf(journeyStepsQuery({ serviceName: 'shop', indices, type: 'click' }));
    const action = queryOf(journeyStepsQuery({ serviceName: 'shop', indices, type: 'action' }));
    const page = queryOf(journeyStepsQuery({ serviceName: 'shop', indices, type: 'page' }));

    expect(click).toContain(
      'event_name == "browser.user_action.click" AND attributes.browser.css_selector IS NOT NULL'
    );
    expect(click).not.toContain('browser.navigation');
    expect(click).not.toContain('page_route');
    expect(action).toContain('event_name LIKE "action.*"');
    expect(action).not.toContain('browser.navigation');
    expect(action).not.toContain('page_route');
    expect(page).toContain('event_name IN ("browser.navigation")');
    expect(page).not.toContain('action.*');
    expect(page).toContain('page_route');
  });

  it('reads every kind of event without one', () => {
    const query = queryOf(journeyStepsQuery({ serviceName: 'shop', indices }));

    expect(query).toContain('event_name IN ("browser.navigation")');
    expect(query).toContain('event_name LIKE "action.*"');
    expect(query).toContain('browser.user_action.click');
  });

  it('counts them in a slice of the sessions when given one', () => {
    expect(
      queryOf(journeyStepsQuery({ serviceName: 'shop', indices, sessionsBelow: '010' }))
    ).toContain('attributes.session.id < "010"');
  });
});

describe('stepDetailsQuery with a slice', () => {
  it('reads where the steps happened in the slice of the sessions they were read from', () => {
    const steps = [{ type: 'action' as const, key: 'pay' }];

    expect(
      queryOf(stepDetailsQuery({ serviceName: 'shop', indices, steps, sessionsBelow: '100' }))
    ).toContain('attributes.session.id < "100"');
    expect(queryOf(stepDetailsQuery({ serviceName: 'shop', indices, steps }))).not.toContain(
      'attributes.session.id <'
    );
  });
});

describe('journeySessionsQuery', () => {
  it("counts the sessions the journey reads: those of the slice, the length and the anchor's", () => {
    const query = queryOf(
      journeySessionsQuery({
        serviceName: 'shop',
        indices,
        direction: 'startsWith',
        anchor: { type: 'page', key: '/cart' },
        sessionSteps: { min: 3 },
        sessionsBelow: '010',
      })
    );

    expect(query).toContain('attributes.session.id < "010"');
    expect(query).toContain('WHERE session_steps >= 3');
    expect(query).toContain('anchor_at = MIN(@timestamp) WHERE step == "page:/cart" BY session');
    expect(query).toMatch(/\| STATS sessions = COUNT_DISTINCT\(session\)$/);
  });

  it('counts every session with a step without an anchor', () => {
    const query = queryOf(
      journeySessionsQuery({ serviceName: 'shop', indices, direction: 'endsWith' })
    );

    expect(query).not.toContain('anchor_at');
    expect(query).toContain('STATS sessions = COUNT_DISTINCT(session)');
  });
});

describe('packed step events', () => {
  it('packs the time, page load, page and step of an event as one value, in one TOP', () => {
    const query = queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' }));

    expect(query).toMatch(
      /step_event = CONCAT\(TO_STRING\(@timestamp\), CASE\(page_load == "load", "L", "-"\), TO_STRING\(BYTE_LENGTH\(page_step\)\), ":", page_step, step\)/
    );
  });

  it('reads back what it packs, a page or a step of any text included', () => {
    const at = Date.parse('2026-12-17T19:00:00.123Z');
    const click = { id: 'click:a[href="x:y"]', at, page: 'page:/köln:2', isLoad: false };
    const load = { id: 'page:/cart', at, page: 'page:/cart', isLoad: true };
    const action = { id: 'action:pay', at, isLoad: false };

    expect(decodeStepEvent(encodeStepEvent(click))).toEqual(click);
    expect(decodeStepEvent(encodeStepEvent(load))).toEqual(load);
    expect(decodeStepEvent(encodeStepEvent(action))).toEqual(action);
    expect(decodeStepEvent('not an event')).toBeUndefined();
  });
});

describe('journeyPickQuery', () => {
  const firstWhereOf = (query: string) => query.match(/\| WHERE ([^|]*)/)?.[1] ?? '';

  it.each([
    [
      'a page by its route',
      { type: 'page' as const, key: '/cart' },
      '(event_name IN ("browser.navigation")) AND attributes.url.template == "/cart"',
    ],
    [
      'a click by its selector',
      { type: 'click' as const, key: '#pay' },
      'event_name == "browser.user_action.click" AND attributes.browser.css_selector == "#pay"',
    ],
    [
      'an action by its event',
      { type: 'action' as const, key: 'pay' },
      'event_name == "action.pay"',
    ],
  ])("reads only the anchor's events, %s, and names no step", (_, anchor, condition) => {
    const query = queryOf(journeyPickQuery({ serviceName: 'shop', indices, anchor }));

    expect(firstWhereOf(query)).toContain(condition);
    expect(query).not.toContain('REPLACE');
    expect(query).not.toContain('step_event');
    expect(query).toContain('| STATS BY session = attributes.session.id');
    expect(query).toMatch(
      new RegExp(
        `STATS sessions = COUNT\\(\\*\\), ids = TOP\\(session, ${JOURNEY_MAX_SESSIONS}, "asc"\\)$`
      )
    );
  });

  it('reads every step of the sessions to bound their length, counting the anchor among them', () => {
    const query = queryOf(
      journeyPickQuery({
        serviceName: 'shop',
        indices,
        anchor: { type: 'page', key: '/cart' },
        sessionSteps: { min: 3, max: 6 },
      })
    );

    expect(firstWhereOf(query)).toContain('event_name LIKE "action.*"');
    expect(query).toContain(
      'STATS steps = COUNT(*), anchor_events = COUNT(*) WHERE (event_name IN ("browser.navigation")) AND attributes.url.template == "/cart" BY session'
    );
    expect(query).toContain('WHERE anchor_events > 0 AND steps >= 3 AND steps <= 6');
  });

  it('reads every step without an anchor, clicks when they are steps', () => {
    const query = queryOf(journeyPickQuery({ serviceName: 'shop', indices, includeClicks: true }));

    expect(firstWhereOf(query)).toContain('attributes.browser.css_selector IS NOT NULL');
    expect(query).not.toContain('anchor_events');
  });

  it('narrows the events by the selected filters', () => {
    const query = queryOf(
      journeyPickQuery({
        serviceName: 'shop',
        indices,
        anchor: { type: 'page', key: '/cart' },
        filters: { browser: [{ value: 'Chrome', exclude: false }] },
      })
    );

    expect(query).toMatch(/\| EVAL filter_browser = /);
  });
});

describe('routelessPageViewsQuery', () => {
  it('finds a page view with a URL and no route, and stops at the first', () => {
    const query = queryOf(routelessPageViewsQuery({ serviceName: 'shop', indices }));

    expect(query).toContain(
      '(attributes.url.template IS NULL OR attributes.url.template == "") AND attributes.url.`full` IS NOT NULL'
    );
    expect(query).toMatch(/\| LIMIT 1$/);
  });
});

describe('reading picked sessions', () => {
  it('reads only the picked sessions, and none of an empty pick', () => {
    expect(
      queryOf(
        journeyQuery({
          serviceName: 'shop',
          indices,
          direction: 'startsWith',
          sessionIds: ['a', 'b"c'],
        })
      )
    ).toContain('attributes.session.id IN ("a", "b\\"c")');
    expect(
      queryOf(
        journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith', sessionIds: [] })
      )
    ).toMatch(/IS NOT NULL AND FALSE/);
  });
});
