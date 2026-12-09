/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import {
  mobileCrashesDiscoverEsql,
  mobilePanelDiscoverEsql,
} from '../../../../common/mobile/discover';
import type { MobileApplicationTabId } from '../../../../common/types/applications';
import { useDiscoverHref } from '../../../hooks/use_discover_href';
import { useEnvironment } from '../../../hooks/use_environment';
import { useIndices } from '../../../hooks/use_indices';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useMobileDiscoverHref } from './use_mobile_discover_href';

jest.mock('../../../hooks/use_discover_href');
jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_indices');
jest.mock('../../../hooks/use_query_param');
jest.mock('../../../hooks/use_time_range');

const mockUrl = ({
  environment,
  osName,
  release,
  crashKind,
}: { environment?: string; osName?: string; release?: string; crashKind?: 'freezes' } = {}) => {
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-2h', rangeTo: 'now' },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
  jest.mocked(useEnvironment).mockReturnValue({ environment, setEnvironment: jest.fn() });
  jest.mocked(useQueryParam).mockImplementation(
    (key) =>
      ({
        value: { osName, release, crashKind }[key as 'osName' | 'release' | 'crashKind'],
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
});

describe('useMobileDiscoverHref', () => {
  it("opens the page's events with every filter of its URL, over its time range", () => {
    mockUrl({ environment: 'production', osName: 'iOS', release: '2.0.0' });

    const { result } = renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    expect(result.current).toBe('/app/discover');
    const [esql, timeRange] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(timeRange).toEqual({ from: 'now-2h', to: 'now' });
    // The same query as the page's KPIs, written for Discover.
    expect(esql).toBe(
      mobilePanelDiscoverEsql(
        { serviceName: 'shop-mobile', osName: 'iOS', release: '2.0.0' },
        { environment: 'production', indices: LOCAL_INDICES }
      )
    );
    expect(esql).toContain('`service.name` == "shop-mobile"');
    expect(esql).toContain('`resource.attributes.os.name` == "iOS"');
    expect(esql).toContain('`service.version` == "2.0.0"');
    expect(esql).toContain('`service.environment` == "production"');
  });

  it('opens every event of the application without filters', () => {
    mockUrl();

    renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toContain('`service.name` == "shop-mobile"');
    expect(esql).not.toContain('os.name` ==');
    expect(esql).not.toContain('service.version` ==');
  });

  it('follows a filter change, so it never opens the previous selection', () => {
    mockUrl({ osName: 'iOS' });
    const { rerender } = renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    mockUrl({ osName: 'Android' });
    rerender();

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toContain('`resource.attributes.os.name` == "Android"');
  });

  it("opens the Crashes tab's crashes over its own range, still relative", () => {
    mockUrl({ environment: 'production', release: '8.4.0' });

    renderHook(() => useMobileDiscoverHref('ride-ios', 'crashes'));

    const [esql, timeRange] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toBe(
      mobileCrashesDiscoverEsql(
        { serviceName: 'ride-ios', release: '8.4.0' },
        { environment: 'production', indices: LOCAL_INDICES }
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
    expect(esql).toBe(
      mobileCrashesDiscoverEsql(
        { serviceName: 'ride-ios' },
        { kind: 'freezes', indices: LOCAL_INDICES }
      )
    );
    expect(esql).toContain('`attributes.elastic.error.kind`');

    rerender({ tab: 'overview' });
    const [overviewEsql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(overviewEsql).toBe(
      mobilePanelDiscoverEsql({ serviceName: 'ride-ios' }, { indices: LOCAL_INDICES })
    );
  });

  it('opens the events of the remote clusters too', () => {
    mockUrl();
    jest.mocked(useIndices).mockReturnValue({
      indices: resolveIndices(['eu-west']),
      isLoading: false,
      isCrossProjectSearch: false,
    });

    renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toContain('eu-west:logs-*.otel-*');
    expect(esql).toContain('eu-west:traces-*.otel-*');
  });

  it('has no link until the indices are known', () => {
    mockUrl();
    jest
      .mocked(useIndices)
      .mockReturnValue({ indices: LOCAL_INDICES, isLoading: true, isCrossProjectSearch: false });

    renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview'));

    const [esql] = jest.mocked(useDiscoverHref).mock.calls.at(-1) ?? [];
    expect(esql).toBeUndefined();
  });

  it('has no link without access to Discover', () => {
    mockUrl();
    jest.mocked(useDiscoverHref).mockReturnValue(undefined);

    expect(
      renderHook(() => useMobileDiscoverHref('shop-mobile', 'overview')).result.current
    ).toBeUndefined();
  });
});
