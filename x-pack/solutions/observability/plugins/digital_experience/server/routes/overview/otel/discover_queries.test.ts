/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { overviewDiscoverQueries } from './discover_queries';

const SCOPE = { serviceName: 'storefront-web', filters: {}, indices: LOCAL_INDICES };

describe('overviewDiscoverQueries', () => {
  it('opens the events of the application over Discover’s time range, newest first', () => {
    const { sessions } = overviewDiscoverQueries(SCOPE);

    // Not the session replay records, which the KPIs leave out too.
    expect(sessions).toContain('FROM logs-*.otel-*, -logs-rum.replay.otel-*, traces-*.otel-*');
    expect(sessions).toContain('service.name == "storefront-web"');
    expect(sessions).toContain('telemetry.sdk.language == "webjs"');
    expect(sessions).toContain('@timestamp >= ?_tstart AND @timestamp < ?_tend');
    expect(sessions).toContain('SORT @timestamp DESC');
    expect(sessions).toContain('SET unmapped_fields = "nullify"');
  });

  it('opens the events of the remote clusters too, without their replay records', () => {
    const { sessions } = overviewDiscoverQueries({
      ...SCOPE,
      indices: resolveIndices(['eu-west']),
    });

    expect(sessions).toContain(
      'FROM logs-*.otel-*, eu-west:logs-*.otel-*, -logs-rum.replay.otel-*, -eu-west:logs-rum.replay.otel-*, traces-*.otel-*, eu-west:traces-*.otel-*'
    );
  });

  it('narrows each tile to the events its value counts', () => {
    const queries = overviewDiscoverQueries(SCOPE);

    expect(queries.pageLoads).toContain('event_name == "browser.navigation_timing"');
    expect(queries.jsErrors).toContain('event_name == "exception"');
    expect(queries.failedHttpRequests).toContain('is_http_request');
    expect(queries.errorFreeSessions).toContain('event_name == "exception" OR');
    expect(queries.errorFreeSessions).toContain('is_http_request');
  });

  it('sorts the load time and request latency tiles by what they measure, the slowest first', () => {
    const { loadTime, requestLatency } = overviewDiscoverQueries(SCOPE);

    expect(loadTime).toContain(
      'TO_DOUBLE(attributes.browser.navigation_timing.load_event_end) IS NOT NULL'
    );
    expect(loadTime).toContain(
      'TO_DOUBLE(attributes.browser.navigation_timing.load_event_end) DESC'
    );
    expect(requestLatency).toContain('duration DESC');
  });

  it('carries the environment, filters and KQL query of the Overview', () => {
    const { pageLoads } = overviewDiscoverQueries({
      indices: LOCAL_INDICES,
      serviceName: 'storefront-web',
      environment: 'production',
      kuery: 'user.id : "42"',
      filters: {
        browser: [{ value: 'Firefox', exclude: false }],
        pageContains: [{ value: '/checkout', exclude: false }],
      },
    });

    expect(pageLoads).toContain('service.environment == "production"');
    expect(pageLoads).toContain('KQL("user.id : \\"42\\"")');
    expect(pageLoads).toContain('Firefox');
    // The URL text narrows the page loads.
    expect(pageLoads).toContain('/checkout');
  });

  it('leaves the URL text out of the tiles that are not page loads', () => {
    const { jsErrors } = overviewDiscoverQueries({
      ...SCOPE,
      filters: { pageContains: [{ value: '/checkout', exclude: false }] },
    });

    expect(jsErrors).not.toContain('/checkout');
  });

  it('matches the events without an environment for "Not defined", and none for all', () => {
    const notDefined = overviewDiscoverQueries({
      ...SCOPE,
      environment: 'ENVIRONMENT_NOT_DEFINED',
    }).sessions;
    const all = overviewDiscoverQueries({ ...SCOPE, environment: 'ENVIRONMENT_ALL' }).sessions;

    expect(notDefined).toContain('IS NULL');
    expect(all).not.toContain('environment');
  });

  it('counts the events with a session id in the session tiles', () => {
    const { sessions, errorFreeSessions, pageLoads } = overviewDiscoverQueries(SCOPE);

    expect(sessions).toContain('IS NOT NULL');
    expect(errorFreeSessions).toContain('IS NOT NULL');
    expect(pageLoads).not.toContain('session.id');
  });

  it('opens the views of the page in the sessions tile with a page filter, as the KPI counts them', () => {
    const filters = { pageUrl: [{ value: '/cart', exclude: false }] };
    const { sessions, pageLoads, jsErrors } = overviewDiscoverQueries({ ...SCOPE, filters });

    expect(sessions).toContain('browser.navigation_timing');
    expect(sessions).toContain('browser.navigation.same_document == TRUE');
    expect(overviewDiscoverQueries(SCOPE).sessions).not.toContain('same_document');
    expect(pageLoads).not.toContain('same_document');
    expect(jsErrors).not.toContain('same_document');
  });

  it('opens every request with a duration for the latency tile, whatever its outcome', () => {
    const { requestLatency } = overviewDiscoverQueries(SCOPE);

    expect(requestLatency).toContain('is_http_request AND duration IS NOT NULL');
    expect(requestLatency).not.toContain('no_response)');
  });

  it('hides the columns that only the conditions read', () => {
    const { requestLatency, sessions } = overviewDiscoverQueries({
      ...SCOPE,
      filters: { browser: [{ value: 'Firefox', exclude: false }] },
    });

    expect(requestLatency).toContain('DROP filter_browser, is_http_request, no_response');
    expect(sessions).toContain('DROP filter_browser');
    expect(sessions).not.toContain('is_http_request');
  });

  it('does not add a KQL condition for a blank query', () => {
    expect(overviewDiscoverQueries({ ...SCOPE, kuery: '  ' }).sessions).not.toContain('KQL(');
  });
});
