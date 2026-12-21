/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { mobileFiltersParam } from '../../common/mobile/mobile_filters';
import { encodeOverviewFilters, readOverviewFilters } from '../../common/overview_filters_param';
import { decodeSessionFacets, encodeSessionFacets } from '../../common/session_facets';
import { digitalExperienceLinkRouter as digitalExperienceRouter } from '../route_definitions';
import { pickSessionsListQuery, sessionsListQueryRt } from '../utils/sessions_list_query';
import { useApplicationLinks } from './use_application_links';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useDigitalExperienceRouter } from './use_digital_experience_router';
import { useKibanaServices } from './use_kibana_services';
import { useListQuery } from './use_list_query';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: jest.fn(),
}));
jest.mock('./use_digital_experience_params');
jest.mock('./use_digital_experience_router');
jest.mock('./use_kibana_services');
jest.mock('./use_list_query');
jest.mock('./use_update_url_query');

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
    notifications: { toasts: { addWarning: jest.fn() } },
    application: {
      getUrlForApp: (appId: string, { path }: { path: string }) => `/app/${appId}${path}`,
    },
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest.mocked(useDigitalExperienceRouter).mockReturnValue(digitalExperienceRouter);
  jest.mocked(useListQuery).mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now' });
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    query: {},
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);
});

const mockRouteQuery = (query: Record<string, string>) =>
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    query,
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);

describe('useApplicationLinks versionErrorsHref', () => {
  const queryOf = (href: string) => new URL(href, 'http://localhost').searchParams;

  it('opens the Errors tab on one version, keeping the other filters and replacing a version', () => {
    const filters =
      encodeOverviewFilters({
        browser: [{ value: 'Chrome', exclude: false }],
        appVersion: [{ value: '1.0.0', exclude: false }],
      }) ?? '';
    mockSearch(`?source=otel&filters=${filters}`);
    mockRouteQuery({ source: 'otel', filters });

    const { result } = renderHook(() => useApplicationLinks('storefront-web', 'otel'));
    const href = result.current.versionErrorsHref('2.0.0');

    expect(href).toMatch(/^\/app\/digital_experience\/storefront-web\/errors\?/);
    expect(readOverviewFilters(queryOf(href).get('filters') ?? undefined)).toEqual({
      browser: [{ value: 'Chrome', exclude: false }],
      appVersion: [{ value: '2.0.0', exclude: false }],
    });
    expect(queryOf(href).get('errorGroup')).toBeNull();
    expect(queryOf(href).get('rangeFrom')).toBe('now-15m');
  });

  it('leaves the Overview filters and query out when asked to', () => {
    const filters = encodeOverviewFilters({ browser: [{ value: 'Chrome', exclude: false }] }) ?? '';
    mockSearch(`?source=otel&filters=${filters}&kuery=user.id:1`);
    mockRouteQuery({ source: 'otel', filters, kuery: 'user.id:1' });

    const { result } = renderHook(() => useApplicationLinks('storefront-web', 'otel'));
    const href = result.current.versionErrorsHref('2.0.0', undefined, { keepFilters: false });

    expect(readOverviewFilters(queryOf(href).get('filters') ?? undefined)).toEqual({
      appVersion: [{ value: '2.0.0', exclude: false }],
    });
    expect(queryOf(href).get('kuery')).toBeNull();
  });

  it('opens the error group of the version when given one', () => {
    mockSearch('?source=otel');
    mockRouteQuery({ source: 'otel' });

    const { result } = renderHook(() => useApplicationLinks('storefront-web', 'otel'));
    const href = result.current.versionErrorsHref('2.0.0', 'abc123');

    expect(queryOf(href).get('errorGroup')).toBe('abc123');
    expect(readOverviewFilters(queryOf(href).get('filters') ?? undefined)).toEqual({
      appVersion: [{ value: '2.0.0', exclude: false }],
    });
  });
});

describe('useApplicationLinks pageErrorsHref', () => {
  const queryOf = (href: string) => new URL(href, 'http://localhost').searchParams;

  it('opens the Errors tab on one page, keeping the other filters and replacing a page filter', () => {
    const filters =
      encodeOverviewFilters({
        browser: [{ value: 'Chrome', exclude: false }],
        pageUrl: [{ value: '/old', exclude: false }],
        pageContains: [{ value: 'checkout', exclude: false }],
      }) ?? '';
    mockSearch(`?source=otel&filters=${filters}`);
    mockRouteQuery({ source: 'otel', filters });

    const { result } = renderHook(() => useApplicationLinks('storefront-web', 'otel'));
    const href = result.current.pageErrorsHref('/products/{slug}');

    expect(href).toMatch(/^\/app\/digital_experience\/storefront-web\/errors\?/);
    expect(readOverviewFilters(queryOf(href).get('filters') ?? undefined)).toEqual({
      browser: [{ value: 'Chrome', exclude: false }],
      pageUrl: [{ value: '/products/{slug}', exclude: false }],
    });
    expect(queryOf(href).get('rangeFrom')).toBe('now-15m');
  });
});

describe('useApplicationLinks', () => {
  const shared = {
    browser: [
      { value: 'Chrome', exclude: false },
      { value: 'Mobile, Safari', exclude: true },
    ],
    os: [{ value: 'Windows', exclude: true }],
    country: [{ value: 'DE', exclude: false }],
  };
  const paramsOf = (href: string) =>
    Object.fromEntries(new URL(href, 'http://localhost').searchParams);
  const sessionsQueryOf = (query: Record<string, string>) => {
    if (!sessionsListQueryRt.is(query)) {
      throw new Error('Invalid session query');
    }
    return pickSessionsListQuery(query);
  };

  it('keeps shared facets on drilldown, replacing or clearing only explicit overrides', () => {
    mockSearch('?source=otel');
    mockRouteQuery({ filters: encodeOverviewFilters(shared) ?? '' });
    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));
    const { sessionsHref, sessionHref } = result.current;

    expect(decodeSessionFacets(paramsOf(sessionsHref()))).toEqual(shared);
    expect(decodeSessionFacets(paramsOf(sessionHref('s-1')))).toEqual(shared);
    expect(paramsOf(sessionsHref(sessionsQueryOf({ browser: 'Firefox' })))).toMatchObject(
      encodeSessionFacets({ ...shared, browser: [{ value: 'Firefox', exclude: false }] })
    );
    const country = [{ value: 'US', exclude: true }];
    const link = sessionsHref(sessionsQueryOf(encodeSessionFacets({ country })));
    expect(decodeSessionFacets(paramsOf(link))).toEqual({ ...shared, country });
    expect(
      decodeSessionFacets(
        paramsOf(sessionsHref({ browser: undefined, os: undefined, country: undefined }))
      )
    ).toEqual({});
  });

  it('keeps all facets for session detail and back, but only shared ones for Overview and Alerts', () => {
    const query = encodeSessionFacets({
      ...shared,
      entryPage: [{ value: '/checkout', exclude: true }],
    });
    mockSearch(`?${new URLSearchParams({ ...query })}`);
    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));
    const { overviewHref, alertsHref, sessionsHref, sessionHref } = result.current;

    for (const href of [overviewHref, alertsHref]) {
      expect(readOverviewFilters(paramsOf(href).filters)).toEqual(shared);
    }
    const sessionsQuery = sessionsQueryOf(query);
    expect(paramsOf(sessionHref('s-1', sessionsQuery))).toMatchObject(query);
    expect(paramsOf(sessionsHref(sessionsQuery))).toMatchObject(query);
  });

  describe('the Overview filters the Sessions list has no facet for', () => {
    const page = { value: '/cart', exclude: false };
    const device = { value: 'Mobile', exclude: false };

    it('carries the page filters, device, query and percentile to Sessions and a session', () => {
      const filters =
        encodeOverviewFilters({
          browser: [{ value: 'Chrome', exclude: false }],
          pageUrl: [page],
          device: [device],
        }) ?? '';
      mockSearch(`?source=otel&filters=${filters}&kuery=user.id:1&percentile=95`);
      mockRouteQuery({ source: 'otel', filters, kuery: 'user.id:1', percentile: '95' });

      const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));
      const { sessionsHref, sessionHref } = result.current;

      [sessionsHref(), sessionHref('s-1')].forEach((href) => {
        const params = paramsOf(href);
        // The shared ones are the list's facets, not in `filters` as well.
        expect(readOverviewFilters(params.filters)).toEqual({ pageUrl: [page], device: [device] });
        expect(params.kuery).toBe('user.id:1');
        expect(params.percentile).toBe('95');
        expect(decodeSessionFacets(params)).toEqual({
          browser: [{ value: 'Chrome', exclude: false }],
        });
      });
    });

    it('adds no filters to Sessions without any', () => {
      const filters =
        encodeOverviewFilters({ browser: [{ value: 'Chrome', exclude: false }] }) ?? '';
      mockSearch(`?source=otel&filters=${filters}`);
      mockRouteQuery({ source: 'otel', filters });

      const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));

      expect(paramsOf(result.current.sessionsHref())).not.toHaveProperty('filters');
    });

    it("restores them with the list's facets on the way back to the Overview and the tabs", () => {
      const sessionFacets = encodeSessionFacets({ browser: [{ value: 'Firefox', exclude: true }] });
      const filters = encodeOverviewFilters({ pageUrl: [page], device: [device] }) ?? '';
      mockSearch(`?${new URLSearchParams({ ...sessionFacets, source: 'otel', filters })}`);
      mockRouteQuery({ source: 'otel', filters });

      const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));
      const { overviewHref, errorsHref } = result.current;

      [overviewHref, errorsHref].forEach((href) =>
        expect(readOverviewFilters(paramsOf(href).filters)).toEqual({
          browser: [{ value: 'Firefox', exclude: true }],
          pageUrl: [page],
          device: [device],
        })
      );
    });
  });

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

  it("keeps a mobile application's crash kind and Crashes and Network queries, so their tabs still show them on the way back", () => {
    jest
      .mocked(useListQuery)
      .mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now', applicationType: 'mobile' });
    mockSearch('?source=otel&applicationType=mobile&crashKind=freezes');
    mockRouteQuery({
      source: 'otel',
      applicationType: 'mobile',
      crashKind: 'freezes',
      crashesKuery: 'release : "1.0.0"',
      networkKuery: 'host : "api.example.com"',
    });

    const { result } = renderHook(() => useApplicationLinks('shop-mobile', 'otel'));
    const { overviewHref, crashesHref, networkHref } = result.current;

    [overviewHref, crashesHref, networkHref].forEach((href) => {
      const { searchParams } = new URL(href, 'http://localhost');
      expect(searchParams.get('crashKind')).toBe('freezes');
      expect(searchParams.get('crashesKuery')).toBe('release : "1.0.0"');
      expect(searchParams.get('networkKuery')).toBe('host : "api.example.com"');
    });
  });

  it('links a session with the part of its page to bring into view', () => {
    mockSearch('?source=otel');
    mockRouteQuery({ source: 'otel' });

    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));
    const { sessionHref } = result.current;

    expect(
      new URL(sessionHref('s-1', {}, 'replay'), 'http://localhost').searchParams.get('focus')
    ).toBe('replay');
    expect(sessionHref('s-1')).not.toContain('focus=');
  });

  it('leaves the mobile filters out of the links of a web application', () => {
    const mobileFilters =
      mobileFiltersParam.encode({ os: [{ value: 'iOS', exclude: false }] }) ?? '';
    mockSearch(`?source=otel&mobileFilters=${mobileFilters}&compare=true`);
    mockRouteQuery({ source: 'otel', mobileFilters, compare: 'true' });

    const { result } = renderHook(() => useApplicationLinks('shop', 'otel'));

    expect(result.current.overviewHref).not.toContain('mobileFilters=');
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

  describe('versionsHref', () => {
    const versionsHrefFor = (listQuery: ReturnType<typeof useListQuery>) => {
      jest.mocked(useListQuery).mockReturnValue(listQuery);
      mockSearch('?source=otel');
      return renderHook(() => useApplicationLinks('my app', 'otel')).result.current.versionsHref;
    };

    it('links the versions dashboard of the application with the time range and environment', () => {
      expect(
        versionsHrefFor({ rangeFrom: 'now-7d', rangeTo: 'now', environment: 'production' })
      ).toBe(
        '/app/digital_experience/my%20app/versions?environment=production&rangeFrom=now-7d&rangeTo=now&source=otel'
      );
    });

    it('has no environment when all are selected', () => {
      expect(versionsHrefFor({ rangeFrom: 'now-15m', rangeTo: 'now' })).toBe(
        '/app/digital_experience/my%20app/versions?rangeFrom=now-15m&rangeTo=now&source=otel'
      );
    });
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
