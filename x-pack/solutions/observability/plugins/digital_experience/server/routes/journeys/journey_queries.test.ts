/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, toSources } from '../../../common/indices';
import { JOURNEY_MAX_SESSION_EVENTS, JOURNEY_MAX_SESSIONS } from '../../../common/journeys';
import { journeyQuery, journeyStepsQuery } from './journey_queries';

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
      `steps = TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, "asc", step), step_times = TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, "asc"), events = COUNT(*) BY session`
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
    expect(query).toContain(`TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, "desc", step)`);
  });

  it('reads every session from its entry, or back from its exit, without an anchor', () => {
    const entries = queryOf(
      journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' })
    );
    const exits = queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'endsWith' }));

    expect(entries).not.toContain('anchor_at');
    expect(entries).toContain('"asc", step)');
    expect(exits).toContain('"desc", step)');
  });

  it('counts every matching session and keeps a sample of them by the hash of their ids', () => {
    const query = queryOf(journeyQuery({ serviceName: 'shop', indices, direction: 'startsWith' }));

    expect(query).toContain('INLINE STATS matching_sessions = COUNT(*)');
    expect(query).toMatch(/EVAL sample_key = MD5\(session\)\s*\| SORT sample_key/);
    expect(query).toContain(`LIMIT ${JOURNEY_MAX_SESSIONS}`);
    expect(query).toContain('KEEP session, steps, step_times, events, matching_sessions');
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

describe('journeyStepsQuery', () => {
  it('counts the sessions of each step, the most first', () => {
    const query = queryOf(journeyStepsQuery({ serviceName: 'shop', indices }));

    expect(query).toContain('STATS sessions = COUNT_DISTINCT(session) BY step');
    expect(query).toContain('SORT sessions DESC, step ASC');
    expect(query).toContain('LIMIT 100');
  });
});
