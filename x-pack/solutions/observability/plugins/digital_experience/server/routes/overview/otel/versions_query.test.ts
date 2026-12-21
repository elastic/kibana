/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { newErrorGroupsQuery, versionCountsQuery, versionsFirstSeenQuery } from './versions_query';

const queryOf = (query: { toRequest: () => { query: string } }): string => query.toRequest().query;

describe('newErrorGroupsQuery', () => {
  const query = queryOf(
    newErrorGroupsQuery({}, LOCAL_INDICES, {
      version: '1.1.0',
      previousVersions: ['1.0.0'],
      rangeStart: 1000,
    })
  );

  it('counts per distinct stack before it fingerprints, as the Errors tab does', () => {
    const perStack = query.indexOf('BY `exception.type`, stored_fingerprint, stack_body');
    const fingerprint = query.indexOf('EVAL fingerprint =');
    const perFingerprint = query.indexOf('BY fingerprint');

    expect(perStack).toBeGreaterThan(-1);
    // The chain of regular expressions runs on the distinct stacks, not on each error
    expect(fingerprint).toBeGreaterThan(perStack);
    expect(perFingerprint).toBeGreaterThan(fingerprint);
  });

  it('keeps the groups that the version has and the earlier versions do not', () => {
    expect(query).toContain('events = COUNT(*) WHERE app_version == "1.1.0"');
    expect(query).toContain('earlier = COUNT(*) WHERE (app_version IN ("1.0.0"))');
    expect(query).toMatch(/WHERE events > 0 AND earlier == 0/);
  });
});

describe('versionsFirstSeenQuery', () => {
  const query = queryOf(versionsFirstSeenQuery(LOCAL_INDICES));

  it('reads page views and page loads only, not every document of the application', () => {
    expect(query).toMatch(
      /WHERE event_name IN \("browser.navigation", "browser.navigation_timing"\)/
    );
  });

  it('lists the newest versions first, capped', () => {
    expect(query).toContain('MIN(@timestamp) BY app_version');
    expect(query).toMatch(/SORT first_seen DESC, app_version \| LIMIT 200/);
  });
});

describe('versionCountsQuery', () => {
  it('counts the sessions of a version by their views of the page with a page filter', () => {
    const query = queryOf(
      versionCountsQuery({ pageUrl: [{ value: '/cart', exclude: false }] }, LOCAL_INDICES)
    );

    expect(query).toMatch(/sessions = COUNT_DISTINCT\(session_id\) WHERE event_name ==/);
  });

  it('counts every session with an event without a page filter', () => {
    const query = queryOf(versionCountsQuery({}, LOCAL_INDICES));

    expect(query).toContain('sessions = COUNT_DISTINCT(session_id),');
  });
});
