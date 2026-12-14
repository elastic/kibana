/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { encode, safeDecode } from '@kbn/rison';
import { mobileFiltersParam } from '../../common/mobile/mobile_filters';
import { encodeOverviewFilters, readOverviewFilters } from '../../common/overview_filters_param';
import { sessionsListStateOf } from '../pages/sessions/hooks/use_sessions_list_query';
import { overviewQueryProps } from '../utils/overview_filters_query';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useOverviewPercentile, useOverviewSearchParams } from './use_overview_search';
import { useTimeRange } from './use_time_range';
import { patchUrlQuery, useUpdateUrlQuery } from './use_update_url_query';
import { useApplyView, useCurrentView } from './use_view_state';

jest.mock('./use_digital_experience_params');
jest.mock('./use_overview_search');
jest.mock('./use_time_range');
jest.mock('./use_update_url_query', () => ({
  ...jest.requireActual('./use_update_url_query'),
  useUpdateUrlQuery: jest.fn(),
}));

const updateUrlQuery = jest.fn();
const shared = {
  browser: [{ value: 'Firefox', exclude: true }],
  os: [{ value: 'Linux', exclude: false }],
  country: [{ value: 'DE', exclude: false }],
};
const errorFilters = {
  ...shared,
  device: [{ value: 'mobile', exclude: false }],
  appVersion: [{ value: '1.1', exclude: false }],
  pageUrl: [{ value: '/checkout', exclude: false }],
};
const pageContains = [{ value: 'cart', exclude: true }];
const currentFilters = encodeOverviewFilters({ ...errorFilters, pageContains });
const errorFacets = encode({ errorType: [{ value: 'TypeError', exclude: false }] });
const networkFacets = encode({ method: [{ value: 'GET', exclude: true }] });

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    path: { serviceName: 'shop' },
    query: { source: 'otel', filters: currentFilters, errorFacets, networkFacets },
  });
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
});

describe('useCurrentView', () => {
  const timeRange = { rangeFrom: 'now-7d', rangeTo: 'now' };

  beforeEach(() => {
    jest.mocked(useOverviewSearchParams).mockReturnValue({ filters: '!((f))', kuery: 'a: b' });
    jest.mocked(useOverviewPercentile).mockReturnValue({
      percentile: 95,
      percentileParam: '95',
      setPercentile: jest.fn(),
    });
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange,
      isTimeRangeInUrl: true,
      setTimeRange: jest.fn(),
    });
  });

  it.each(['mobileOverview', 'mobileCrashes'] as const)(
    'round-trips only the applied filters and query for %s',
    (tab) => {
      const mobileFilters = mobileFiltersParam.encode({ os: [{ value: 'iOS', exclude: true }] });
      const crashesKuery = 'error.type: timeout';
      if (!overviewQueryProps.kuery.is(crashesKuery)) {
        throw new Error('Invalid Crashes query fixture');
      }
      const crashKind = 'freezes';
      jest.mocked(useDigitalExperienceParams).mockReturnValue({
        path: { serviceName: 'shop' },
        query: { source: 'otel', mobileFilters, crashesKuery, crashKind, compare: 'true' },
      });

      const { state, timeRange: savedRange } = renderHook(() => useCurrentView(tab)).result.current;
      expect(jest.mocked(useDigitalExperienceParams).mock.calls).toEqual([['/{serviceName}']]);
      expect(state).toStrictEqual(
        tab === 'mobileCrashes'
          ? { tab, mobileFilters, kuery: crashesKuery, crashKind }
          : { tab, mobileFilters, kuery: 'a: b' }
      );
      expect(savedRange).toEqual(timeRange);

      renderHook(() => useApplyView()).result.current({ name: 'Saved', ...state, ...savedRange });
      expect(updateUrlQuery).toHaveBeenCalledTimes(1);
      expect(updateUrlQuery.mock.calls[0]).toStrictEqual([
        tab === 'mobileCrashes'
          ? { mobileFilters, crashesKuery, crashKind, crashGroup: undefined, ...timeRange }
          : { mobileFilters, kuery: 'a: b', ...timeRange },
      ]);
    }
  );

  it('keeps Errors filters and query without the URL text or percentile', () => {
    jest
      .mocked(useOverviewSearchParams)
      .mockReturnValue({ filters: currentFilters, kuery: 'a: b' });
    expect(renderHook(() => useCurrentView('errors')).result.current).toEqual({
      state: {
        tab: 'errors',
        filters: encodeOverviewFilters(errorFilters),
        kuery: 'a: b',
        errorFacets,
      },
      timeRange,
    });
    expect(useDigitalExperienceParams).toHaveBeenCalledWith('/{serviceName}/errors');
  });

  it('keeps only the shared client filters and request facets on Network', () => {
    jest
      .mocked(useOverviewSearchParams)
      .mockReturnValue({ filters: currentFilters, kuery: 'a: b' });
    expect(renderHook(() => useCurrentView('network')).result.current).toEqual({
      state: { tab: 'network', filters: encodeOverviewFilters(shared), networkFacets },
      timeRange,
    });
    expect(useDigitalExperienceParams).toHaveBeenCalledWith('/{serviceName}/network');
  });

  it('keeps only Sessions filters, without the table state or Overview params', () => {
    const filters = {
      search: 'checkout',
      browser: 'Chrome',
      os: 'Linux',
      country: 'DE',
      entryPage: '/cart',
      duration: 'over30m' as const,
      withJsErrors: true,
      withFailedRequests: true,
      withFrustration: true,
      withReplay: true,
      withoutUser: true,
    };
    const sessions = { ...sessionsListStateOf({}), ...filters, page: 4, perPage: 50 };
    const { result } = renderHook(() => useCurrentView(sessions));
    expect(result.current).toEqual({ state: { sessions: expect.any(String) }, timeRange });
    expect(safeDecode(result.current.state.sessions ?? '')).toEqual({ version: 1, ...filters });
  });

  it('reads the filters, query and percentile of the URL, and its time range apart', () => {
    expect(renderHook(() => useCurrentView()).result.current).toEqual({
      state: { filters: '!((f))', kuery: 'a: b', percentile: '95' },
      timeRange,
    });
  });
});

describe('useApplyView', () => {
  const apply = (view: Parameters<ReturnType<typeof useApplyView>>[0]) => {
    renderHook(() => useApplyView()).result.current(view);
    return updateUrlQuery.mock.calls[0][0];
  };

  it('clears missing mobile Overview selections without changing Crashes or the time range', () => {
    expect(apply({ name: 'All', tab: 'mobileOverview' })).toStrictEqual({
      mobileFilters: undefined,
      kuery: undefined,
    });
  });

  it('returns to crashes and clears the open group without changing Overview or the time range', () => {
    expect(apply({ name: 'All', tab: 'mobileCrashes' })).toStrictEqual({
      mobileFilters: undefined,
      crashesKuery: undefined,
      crashKind: undefined,
      crashGroup: undefined,
    });
  });

  it('applies Errors as one change, retaining only the unrelated URL text filter', () => {
    const patch = apply({
      name: 'errors',
      tab: 'errors',
      filters: encodeOverviewFilters({ country: shared.country }),
      errorFacets,
      kuery: 'a: b',
      rangeFrom: 'now-1h',
      rangeTo: 'now',
    });
    expect(patch).toEqual({
      filters: encodeOverviewFilters({ country: shared.country, pageContains }),
      errorFacets,
      kuery: 'a: b',
      rangeFrom: 'now-1h',
      rangeTo: 'now',
    });
    expect(updateUrlQuery).toHaveBeenCalledTimes(1);
  });

  it('clears missing Errors query and facets without changing the time range', () => {
    expect(apply({ name: 'all', tab: 'errors' })).toStrictEqual({
      filters: encodeOverviewFilters({ pageContains }),
      errorFacets: undefined,
      kuery: undefined,
    });
  });

  it('applies Network without changing the query, percentile or other Overview selections', () => {
    const patch = apply({ name: 'network', tab: 'network', networkFacets });
    expect(Object.keys(patch).sort()).toEqual(['filters', 'networkFacets']);
    expect(patch.networkFacets).toBe(networkFacets);
    const { device, appVersion, pageUrl } = errorFilters;
    expect(readOverviewFilters(patch.filters)).toEqual({
      device,
      appVersion,
      pageUrl,
      pageContains,
    });
  });

  it('does not lose the entire selection if merging two valid sets exceeds the URL limit', () => {
    const pageUrl = Array.from({ length: 8 }, (_, index) => ({
      value: `/${index}${'a'.repeat(1006)}`,
      exclude: false,
    }));
    expect(readOverviewFilters(encodeOverviewFilters({ pageUrl }))).toEqual({ pageUrl });
    expect(readOverviewFilters(encodeOverviewFilters({ pageUrl, pageContains }))).toEqual({});
    const error = renderHook(() => useApplyView()).result.current({
      name: 'long pages',
      tab: 'errors',
      filters: encodeOverviewFilters({ pageUrl }),
    });
    expect(error).toMatch(/too long/i);
    expect(updateUrlQuery).not.toHaveBeenCalled();
  });

  it('replaces Sessions filters and the time range, clearing old drilldowns and resetting page', () => {
    const facets = encode({ browser: [{ value: 'Safari', exclude: true }] });
    const sessions = encode({
      version: 1,
      search: 'shop',
      facets,
      country: 'NL',
      duration: 'under10s',
      withReplay: true,
    });
    const patch = apply({ name: 'a', sessions, rangeFrom: 'now-1h', rangeTo: 'now' });
    const before =
      'page=2&perPage=25&sortDirection=asc&browser=Chrome&os=Linux&entryPage=abc&withFailedRequests=true&withoutUser=true&frustrationPage=home&frustrationTarget=button&withJsErrors=true&withFrustration=true';
    const after = patchUrlQuery(before, patch);
    expect(Object.fromEntries(new URLSearchParams(after))).toEqual({
      perPage: '25',
      sortDirection: 'asc',
      search: 'shop',
      facets,
      country: 'NL',
      duration: 'under10s',
      withReplay: 'true',
      rangeFrom: 'now-1h',
      rangeTo: 'now',
    });
    expect(updateUrlQuery).toHaveBeenCalledTimes(1);
  });

  it('clears compound selections without changing the time range when no time was saved', () => {
    const patch = apply({ name: 'all', sessions: encode({ version: 1 }) });
    expect(
      patchUrlQuery('search=old&facets=old&withReplay=true&duration=over30m&rangeTo=now', patch)
    ).toBe('rangeTo=now');
  });

  it('ignores an invalid Sessions view', () => {
    renderHook(() => useApplyView()).result.current({ name: 'a', sessions: 'broken' });
    expect(updateUrlQuery).not.toHaveBeenCalled();
  });

  it('replaces the filters, query and percentile in one URL update, and leaves the time alone', () => {
    expect(apply({ name: 'a', filters: '!((f))', kuery: 'a: b', percentile: '95' })).toEqual({
      filters: '!((f))',
      kuery: 'a: b',
      percentile: '95',
    });
    expect(updateUrlQuery).toHaveBeenCalledTimes(1);
  });

  it('removes what the view lacks, so the filters of before are not kept', () => {
    expect(apply({ name: 'a' })).toEqual({
      filters: undefined,
      kuery: undefined,
      percentile: undefined,
    });
  });

  it('keeps the default percentile out of the URL', () => {
    expect(apply({ name: 'a', percentile: '75' })).toMatchObject({ percentile: undefined });
  });

  it('sets the time range when the view kept one', () => {
    expect(apply({ name: 'a', rangeFrom: 'now-7d', rangeTo: 'now' })).toMatchObject({
      rangeFrom: 'now-7d',
      rangeTo: 'now',
    });
  });
});
