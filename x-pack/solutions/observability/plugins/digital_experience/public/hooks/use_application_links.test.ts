/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { mobileFiltersParam } from '../../common/mobile/mobile_filters';
import { encodeOverviewFilters } from '../../common/overview_filters_param';
import { digitalExperienceLinkRouter as digitalExperienceRouter } from '../route_definitions';
import { useApplicationLinks } from './use_application_links';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useDigitalExperienceRouter } from './use_digital_experience_router';
import { useKibanaServices } from './use_kibana_services';
import { useListQuery } from './use_list_query';
import { useSharedFilters } from './use_shared_filters';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: jest.fn(),
}));
jest.mock('./use_digital_experience_params');
jest.mock('./use_digital_experience_router');
jest.mock('./use_kibana_services');
jest.mock('./use_list_query');
jest.mock('./use_shared_filters', () => ({
  ...jest.requireActual('./use_shared_filters'),
  useSharedFilters: jest.fn(),
}));

const mockSearch = (search: string) =>
  jest.mocked(useLocation).mockReturnValue({
    search,
    pathname: '/shop-mobile',
    hash: '',
    state: undefined,
    key: '',
  });

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    application: {
      getUrlForApp: (appId: string, { path }: { path: string }) => `/app/${appId}${path}`,
    },
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest.mocked(useDigitalExperienceRouter).mockReturnValue(digitalExperienceRouter);
  jest.mocked(useListQuery).mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now' });
  jest.mocked(useSharedFilters).mockReturnValue({});
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    query: {},
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);
});

const mockRouteQuery = (query: Record<string, string>) =>
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    query,
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);

describe('useApplicationLinks', () => {
  it("keeps a mobile application's type and filters, as the route validated them", () => {
    const mobileFilters =
      mobileFiltersParam.encode({ osVersion: [{ value: 'iOS 18', exclude: true }] }) ?? '';
    jest
      .mocked(useListQuery)
      .mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now', applicationType: 'mobile' });
    mockSearch(`?source=otel&applicationType=mobile&mobileFilters=${mobileFilters}`);
    mockRouteQuery({ source: 'otel', applicationType: 'mobile', mobileFilters });

    const { result } = renderHook(() => useApplicationLinks('shop-mobile', 'otel'));

    [result.current.overviewHref, result.current.crashesHref].forEach((href) =>
      expect(new URL(href, 'http://localhost').searchParams.get('mobileFilters')).toBe(
        mobileFilters
      )
    );
    expect(result.current.crashesHref).toMatch(
      /^\/app\/digital_experience\/shop-mobile\/crashes\?/
    );
  });

  it("moves an older URL's OS and release into the mobile filters of its links", () => {
    jest
      .mocked(useListQuery)
      .mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now', applicationType: 'mobile' });
    mockSearch('?source=otel&applicationType=mobile&osName=iOS&release=2.0.0');
    mockRouteQuery({ source: 'otel', applicationType: 'mobile', osName: 'iOS', release: '2.0.0' });

    const { result } = renderHook(() => useApplicationLinks('shop-mobile', 'otel'));

    const query = new URL(result.current.overviewHref, 'http://localhost').searchParams;
    expect(query.has('osName')).toBe(false);
    expect(query.has('release')).toBe(false);
    expect(mobileFiltersParam.read(query.get('mobileFilters') ?? undefined)).toEqual({
      os: [{ value: 'iOS', exclude: false }],
      release: [{ value: '2.0.0', exclude: false }],
    });
  });

  it("keeps a mobile application's Compare, so its breadcrumb and tab lead back to it", () => {
    jest
      .mocked(useListQuery)
      .mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now', applicationType: 'mobile' });
    mockSearch('?source=otel&applicationType=mobile&compare=true');
    mockRouteQuery({ source: 'otel', applicationType: 'mobile', compare: 'true' });

    const { result } = renderHook(() => useApplicationLinks('shop-mobile', 'otel'));

    expect(
      new URL(result.current.overviewHref, 'http://localhost').searchParams.get('compare')
    ).toBe('true');
  });

  it("keeps a mobile application's crash kind, so the Crashes tab still groups the freezes on the way back", () => {
    jest
      .mocked(useListQuery)
      .mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now', applicationType: 'mobile' });
    mockSearch('?source=otel&applicationType=mobile&crashKind=freezes');
    mockRouteQuery({ source: 'otel', applicationType: 'mobile', crashKind: 'freezes' });

    const { result } = renderHook(() => useApplicationLinks('shop-mobile', 'otel'));
    const { overviewHref, crashesHref } = result.current;

    [overviewHref, crashesHref].forEach((href) => {
      expect(new URL(href, 'http://localhost').searchParams.get('crashKind')).toBe('freezes');
    });
  });

  it('leaves the OS and release out of the links of a web application', () => {
    mockSearch('?source=otel&osName=iOS&release=2.0.0&compare=true');
    mockRouteQuery({ source: 'otel', osName: 'iOS', release: '2.0.0', compare: 'true' });

    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));

    expect(result.current.overviewHref).not.toContain('osName=');
    expect(result.current.overviewHref).not.toContain('release=');
  });

  it("keeps a web application's Compare in every tab, so the Overview still has it on the way back", () => {
    mockSearch('?source=otel&compare=true');
    mockRouteQuery({ source: 'otel', compare: 'true' });

    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));
    const { overviewHref, errorsHref, networkHref, reportsHref, sessionsHref } = result.current;

    [overviewHref, errorsHref, networkHref, reportsHref, sessionsHref()].forEach((href) => {
      expect(new URL(href, 'http://localhost').searchParams.get('compare')).toBe('true');
    });
  });

  it('leaves Compare out of the links while it is off', () => {
    mockSearch('?source=otel');
    mockRouteQuery({ source: 'otel' });

    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));

    expect(result.current.errorsHref).not.toContain('compare=');
    expect(result.current.overviewHref).not.toContain('compare=');
  });

  describe('frustrationHref', () => {
    const frustrationHrefFor = (listQuery: ReturnType<typeof useListQuery>) => {
      jest.mocked(useListQuery).mockReturnValue(listQuery);
      mockSearch('?source=otel');
      return renderHook(() => useApplicationLinks('my app', 'otel')).result.current.frustrationHref;
    };

    it('links the frustration page of the application with the time range and environment', () => {
      expect(
        frustrationHrefFor({ rangeFrom: 'now-7d', rangeTo: 'now', environment: 'production' })
      ).toBe(
        '/app/digital_experience/my%20app/frustration?environment=production&rangeFrom=now-7d&rangeTo=now&source=otel'
      );
    });

    it('has no environment when all are selected', () => {
      expect(frustrationHrefFor({ rangeFrom: 'now-15m', rangeTo: 'now' })).toBe(
        '/app/digital_experience/my%20app/frustration?rangeFrom=now-15m&rangeTo=now&source=otel'
      );
    });

    it('keeps the applications list filter, so the breadcrumb leads back to the same list', () => {
      expect(
        frustrationHrefFor({ rangeFrom: 'now-15m', rangeTo: 'now', sourceFilter: 'otel' })
      ).toContain('sourceFilter=otel');
    });

    it("keeps the Overview's filters and KQL query, so its back link restores them", () => {
      const filters = encodeOverviewFilters({ browser: [{ value: 'Chrome', exclude: false }] });
      mockRouteQuery({ ...(filters ? { filters } : {}), kuery: 'url.full : *checkout*' });

      const href = new URL(
        frustrationHrefFor({ rangeFrom: 'now-15m', rangeTo: 'now' }),
        'http://localhost'
      );

      expect(href.searchParams.get('filters')).toBe(filters);
      expect(href.searchParams.get('kuery')).toBe('url.full : *checkout*');
    });
  });

  it("leaves the Overview's filters and query out of the report links, which cover the whole application", () => {
    mockSearch('?source=otel&kuery=host.name%3Aa');
    mockRouteQuery({ source: 'otel', kuery: 'host.name:a' });

    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));

    expect(result.current.errorsHref).toContain('kuery=');
    expect(result.current.reportsHref).not.toContain('kuery=');
    expect(result.current.scorecardReportHref).not.toContain('kuery=');
  });

  it('opens the scorecard at the last week, not the range the picker holds', () => {
    mockSearch('?source=otel&rangeFrom=now-15m&rangeTo=now');
    mockRouteQuery({ source: 'otel' });

    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));

    const href = new URL(result.current.scorecardReportHref, 'http://localhost');
    expect(href.searchParams.get('rangeFrom')).toBe('now-7d/d');
    expect(href.searchParams.get('rangeTo')).toBe('now-1d/d');
    expect(result.current.reportsHref).not.toContain('now-7d');
  });
});
