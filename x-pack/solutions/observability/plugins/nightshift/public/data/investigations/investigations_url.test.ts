/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildInvestigationsPath,
  buildInvestigationsSearch,
  DEFAULT_HOMEPAGE_TIME_RANGE,
  DEFAULT_INVESTIGATIONS_TIME_RANGE,
  parseInvestigationsSearch,
  sectionIdToInvestigationsFilters,
} from './investigations_url';

describe('investigations_url', () => {
  it('defaults the homepage time picker to the last 3 calendar days', () => {
    expect(DEFAULT_HOMEPAGE_TIME_RANGE).toEqual({ from: 'now-7d', to: 'now' });
  });

  it('still serializes severity and non-default ranges when asked', () => {
    expect(
      buildInvestigationsPath({
        query: 'x',
        severity: ['high'],
        state: ['open'],
        rangeFrom: 'now-24h',
        rangeTo: 'now',
      })
    ).toBe('/investigations?query=x&severity=high&state=open&rangeFrom=now-24h');
  });

  it('maps Home In progress View all onto Open (in progress is a label, not a list state)', () => {
    expect(sectionIdToInvestigationsFilters('in-progress')).toEqual({
      severity: [],
      state: ['open'],
    });
  });

  it('maps legacy state=in-progress onto open', () => {
    expect(parseInvestigationsSearch('?state=in-progress')).toEqual({
      query: '',
      severity: [],
      state: ['open'],
      rangeFrom: DEFAULT_INVESTIGATIONS_TIME_RANGE.from,
      rangeTo: DEFAULT_INVESTIGATIONS_TIME_RANGE.to,
    });
  });

  it('drops legacy state=archived from the URL', () => {
    expect(parseInvestigationsSearch('?state=archived&state=open')).toEqual({
      query: '',
      severity: [],
      state: ['open'],
      rangeFrom: DEFAULT_INVESTIGATIONS_TIME_RANGE.from,
      rangeTo: DEFAULT_INVESTIGATIONS_TIME_RANGE.to,
    });
  });

  it('merges an old affected parameter into team and stops writing it', () => {
    const state = parseInvestigationsSearch('?team=a&affected=b&affected=a');

    expect(state.team).toEqual(['a', 'b']);
    expect(state).not.toHaveProperty('affected');
    expect(buildInvestigationsSearch(state)).toBe('?team=a&team=b');
  });

  it('ignores a leftover tag parameter and never writes one', () => {
    const state = parseInvestigationsSearch('?tag=team%3Asearch');

    expect(state).not.toHaveProperty('tag');
    expect(buildInvestigationsSearch(state)).not.toContain('tag');
  });
});

describe('groupBy', () => {
  it('is written only for service, and read back', () => {
    const state = parseInvestigationsSearch('?groupBy=service');

    expect(state.groupBy).toBe('service');
    expect(buildInvestigationsSearch(state)).toBe('?groupBy=service');
    expect(parseInvestigationsSearch('?groupBy=nonsense')).not.toHaveProperty('groupBy');
    expect(buildInvestigationsSearch({ ...state, groupBy: undefined })).toBe('');
  });
});

describe('column filters', () => {
  it('reads and writes the filters the search makes on a team or service column', () => {
    const state = parseInvestigationsSearch(
      '?responsible=commerce&impactedTeam=fulfillment&causal=db&impactedService=cart&teamRole=x'
    );

    expect(state).toMatchObject({
      responsible: ['commerce'],
      impactedTeam: ['fulfillment'],
      causal: ['db'],
      impactedService: ['cart'],
    });
    expect(buildInvestigationsSearch(state)).toBe(
      '?responsible=commerce&impactedTeam=fulfillment&causal=db&impactedService=cart'
    );
    expect(parseInvestigationsSearch('')).not.toHaveProperty('causal');
  });
});
