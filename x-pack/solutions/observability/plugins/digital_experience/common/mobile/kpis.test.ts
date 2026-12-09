/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../indices';
import { mobileDocuments } from './documents';
import { getPreviousPeriod, toComparedValue, withKpiStats } from './kpis';

const DAY = 24 * 60 * 60 * 1000;

describe('getPreviousPeriod', () => {
  it('is the period of equal length that ends where the range starts', () => {
    expect(getPreviousPeriod(10 * DAY, 17 * DAY)).toEqual({ start: 3 * DAY, end: 10 * DAY });
  });
});

describe('toComparedValue', () => {
  it('has a delta only when both values are known', () => {
    expect(toComparedValue(5, 3)).toEqual({ value: 5, previous: 3, delta: 2 });
    expect(toComparedValue(null, 3)).toEqual({ value: null, previous: 3, delta: null });
  });
});

describe('withKpiStats', () => {
  it('counts the documents, sessions, users, exceptions and crashed sessions and users', () => {
    const printed = withKpiStats(mobileDocuments({ indices: LOCAL_INDICES })).print('basic');

    expect(printed).toContain(
      '| STATS docs = COUNT(*), sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL))), users = COUNT_DISTINCT(CASE(`resource.attributes.app.installation.id` != "", `resource.attributes.app.installation.id`, NULL)), exceptions = COUNT(`attributes.exception.type`), crashed_sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL))) WHERE (event_name IN ("app.crash", "crash"))'
    );
    expect(printed).toContain(
      'crashed_users = COUNT_DISTINCT(CASE(`resource.attributes.app.installation.id` != "", `resource.attributes.app.installation.id`, NULL)) WHERE (event_name IN ("app.crash", "crash"))'
    );
    expect(printed).not.toContain('session.start');
  });

  it('averages and counts the cold and warm starts in the same STATS', () => {
    const printed = withKpiStats(mobileDocuments({ indices: LOCAL_INDICES })).print('basic');

    expect(printed).toContain('| EVAL cold_start_ms = CASE(');
    expect(printed).toContain(
      'cold_start = AVG(cold_start_ms), cold_starts = COUNT(cold_start_ms), warm_start = AVG(warm_start_ms), warm_starts = COUNT(warm_start_ms)'
    );
  });
});
