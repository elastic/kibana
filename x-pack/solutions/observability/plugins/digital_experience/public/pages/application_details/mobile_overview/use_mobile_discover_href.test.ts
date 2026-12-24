/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import {
  mobileCrashesDiscoverEsql,
  mobileNetworkDiscoverEsql,
  mobilePanelDiscoverEsql,
} from '../../../../common/mobile/discover';
import type { MobileFilters } from '../../../../common/mobile/mobile_filters';
import type { MobileApplicationTabId } from '../../../../common/types/applications';
import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { useDiscoverHref } from '../../../hooks/use_discover_href';
import { useIndices } from '../../../hooks/use_indices';
import { useEnvironment } from '../../../hooks/use_environment';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useProjectRouting } from '../../../hooks/use_project_routing';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useIsDiscoverLocalOnly, useMobileDiscoverHref } from './use_mobile_discover_href';

jest.mock('../../../hooks/use_discover_href');
jest.mock('../../../hooks/use_indices');
jest.mock('../../../hooks/use_project_routing');
jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_mobile_filters');
jest.mock('../../../hooks/use_query_param');
jest.mock('../../../hooks/use_time_range');

const include = (value: string) => [{ value, exclude: false }];

const mockUrl = ({
  environment,
  filters = {},
  crashKind,
  networkKuery,
}: {
  environment?: string;
  filters?: MobileFilters;
  crashKind?: 'freezes';
  networkKuery?: string;
} = {}) => {
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-2h', rangeTo: 'now' },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
  jest.mocked(useEnvironment).mockReturnValue({ environment, setEnvironment: jest.fn() });
  jest.mocked(useMobileFilters).mockReturnValue({
    filters,
    param: undefined,
    setFilter: jest.fn(),
    setFilters: jest.fn(),
    clearFilters: jest.fn(),
    hasActiveFilters: Object.keys(filters).length > 0,
  });
  jest.mocked(useQueryParam).mockImplementation(
    (key) =>
      ({
        value: { crashKind, networkKuery }[key as 'crashKind' | 'networkKuery'],
        setValue: jest.fn(),
      }) as ReturnType<typeof useQueryParam>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useDiscoverHref).mockReturnValue('/app/discover');
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  jest.mocked(useProjectRouting).mockReturnValue(undefined);
});

describe('useMobileDiscoverHref', () => {
  it("opens the page's events with every filter of its URL, over its time range", () => {
    const filters = {
      os: include('iOS'),
      release: include('2.0.0'),
      network: [{ value: 'cell', exclude: true }],
    };
    mockUrl({ environment: 'production', filters });

    const { result } = renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    expect(result.current).toBe('/app/discover');
    const [esql, timeRange] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(timeRange).toEqual({ from: 'now-2h', to: 'now' });
    // The same query as the page's KPIs, written for Discover.
    expect(esql).toBe(
      mobilePanelDiscoverEsql(
        { serviceName: 'shop-mobile', filters },
        { environment: 'production' }
      )
    );
    expect(esql).toContain('`service.name` == "shop-mobile"');
    expect(esql).toContain('`resource.attributes.os.name` IN ("iOS")');
    expect(esql).toContain('`service.version` IN ("2.0.0")');
    expect(esql).toContain('NOT (`attributes.network.connection.type` IN ("cell"))');
    expect(esql).toContain('`service.environment` == "production"');
  });

  it('opens every event of the application without filters', () => {
    mockUrl();

    renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toContain('`service.name` == "shop-mobile"');
    expect(esql).toBe(mobilePanelDiscoverEsql({ serviceName: 'shop-mobile' }, {}));
    expect(esql).not.toContain('service.version` IN');
  });

  it('follows a filter change, so it never opens the previous selection', () => {
    mockUrl({ filters: { os: include('iOS') } });
    const { rerender } = renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    mockUrl({ filters: { os: include('Android') } });
    rerender();

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toContain('`resource.attributes.os.name` IN ("Android")');
  });

  it("opens the Crashes tab's crashes over its own range, still relative", () => {
    mockUrl({ environment: 'production', filters: { release: include('8.4.0') } });

    renderHook(() => useMobileDiscoverHref('ride-ios', 'crashes'));

    const [esql, timeRange] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toBe(
      mobileCrashesDiscoverEsql(
        { serviceName: 'ride-ios', filters: { release: include('8.4.0') } },
        { environment: 'production' }
      )
    );
    // Discover resolves "now" when the link opens, so it never shows an older window.
    expect(timeRange).toEqual({ from: 'now-2h', to: 'now' });
  });

  it("opens the Crashes tab's freezes when it groups them, but not on another tab", () => {
    mockUrl({ crashKind: 'freezes' });

    const { rerender } = renderHook(
      ({ tab }: { tab: MobileApplicationTabId }) => useMobileDiscoverHref('ride-ios', tab),
      { initialProps: { tab: 'crashes' } }
    );

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toBe(mobileCrashesDiscoverEsql({ serviceName: 'ride-ios' }, { kind: 'freezes' }));
    expect(esql).toContain('`attributes.elastic.error.kind`');

    rerender({ tab: 'overview' });
    const [overviewEsql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(overviewEsql).toBe(mobilePanelDiscoverEsql({ serviceName: 'ride-ios' }, {}));
  });

  it("opens the Network tab's HTTP requests with the URL's filters and range", () => {
    const filters = { os: include('iOS'), network: [{ value: 'cell', exclude: true }] };
    mockUrl({ environment: 'production', filters });

    renderHook(() => useMobileDiscoverHref('shop-mobile', 'network'));

    const [esql, timeRange] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toBe(
      mobileNetworkDiscoverEsql(
        { serviceName: 'shop-mobile', filters },
        { environment: 'production' }
      )
    );
    expect(esql).toContain('`resource.attributes.os.name` IN ("iOS")');
    expect(esql).toContain('NOT (`attributes.network.connection.type` IN ("cell"))');
    expect(esql).toContain('SORT @timestamp DESC');
    expect(timeRange).toEqual({ from: 'now-2h', to: 'now' });
  });

  it("keeps the Network tab's KQL query, which is on the spans Discover lists", () => {
    const networkKuery = 'attributes.url.path : "/api/search"';
    mockUrl({ networkKuery });

    renderHook(() => useMobileDiscoverHref('shop-mobile', 'network'));

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toBe(
      mobileNetworkDiscoverEsql(
        { serviceName: 'shop-mobile', filters: {} },
        { kuery: networkKuery }
      )
    );
    expect(esql).toContain('KQL(');
  });

  it("carries the space's project routing under cross-project search, and none otherwise", () => {
    mockUrl();
    jest.mocked(useProjectRouting).mockReturnValue('_alias:*');
    jest.mocked(useIndices).mockReturnValue({
      indices: { ...LOCAL_INDICES, isCrossProjectSearch: true },
      isLoading: false,
      isCrossProjectSearch: true,
    });

    const { rerender } = renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));
    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toContain('SET project_routing = "_alias:*";');

    jest
      .mocked(useIndices)
      .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
    rerender();
    const [localEsql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(localEsql).not.toContain('project_routing');
  });

  it('has no link without access to Discover', () => {
    mockUrl();
    jest.mocked(useDiscoverHref).mockReturnValue(undefined);

    expect(
      renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview')).result.current
    ).toBeUndefined();
  });
});

describe('useIsDiscoverLocalOnly', () => {
  it('is true when classic remote clusters are selected', () => {
    jest.mocked(useIndices).mockReturnValue({
      indices: resolveIndices(['eu-west']),
      isLoading: false,
      isCrossProjectSearch: false,
    });
    expect(renderHook(() => useIsDiscoverLocalOnly()).result.current).toBe(true);
  });

  it('is false for this cluster alone', () => {
    jest
      .mocked(useIndices)
      .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
    expect(renderHook(() => useIsDiscoverLocalOnly()).result.current).toBe(false);
  });
});
