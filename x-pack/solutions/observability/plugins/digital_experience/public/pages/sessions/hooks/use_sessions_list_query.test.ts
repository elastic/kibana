/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useParams } from '@kbn/typed-react-router-config';
import { encodeSessionFacets } from '../../../../common/session_facets';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import { sessionsListRequestQuery } from './sessions_list_request';
import { sessionsHistogramRequestQuery } from './use_sessions_histogram';
import { useSessionsAlertFilters, useSessionsListQuery } from './use_sessions_list_query';

jest.mock('../../../hooks/use_update_url_query');

jest.mock('@kbn/typed-react-router-config', () => ({
  ...jest.requireActual('@kbn/typed-react-router-config'),
  useParams: jest.fn(),
}));

const mockQuery = (query: Record<string, unknown> | undefined) =>
  jest
    .mocked(useParams)
    .mockReturnValue(query ? { path: { serviceName: 'otel-shop' }, query } : undefined);

const browser = [
  { value: 'Chrome', exclude: false },
  { value: 'Firefox', exclude: true },
];
const { facets } = encodeSessionFacets({ browser });

describe('useSessionsListQuery', () => {
  it('reads facet changes from the URL, resetting pagination on edit and clear', () => {
    const updateUrl = jest.fn();
    jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrl);
    mockQuery({ page: 3 });
    const { result, rerender } = renderHook(() => useSessionsListQuery());
    expect(result.current.hasActiveFilters).toBe(false);

    act(() => result.current.update({ facets }));
    expect(updateUrl).toHaveBeenCalledWith(
      { facets },
      expect.objectContaining({ remove: ['page'] })
    );
    mockQuery({ facets });
    rerender();
    expect(result.current.hasActiveFilters).toBe(true);
    expect(result.current.state).toMatchObject({ facets, page: 0 });

    act(() => result.current.clearFilters());
    expect(updateUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({ browser: undefined, facets: undefined }),
      expect.objectContaining({ remove: ['page'] })
    );
  });

  it('sends the same scalar and compound facets to the list and histogram', () => {
    mockQuery({ facets, country: 'DE', page: 2 });
    const { result } = renderHook(() => useSessionsListQuery());
    const args = {
      state: result.current.state,
      dateRange: { startDate: '2026-10-20T10:00:00Z', endDate: '2026-10-20T10:15:00Z' },
      environment: undefined,
    };
    expect(sessionsListRequestQuery(args)).toMatchObject({ facets, country: 'DE', page: 2 });
    const histogram = sessionsHistogramRequestQuery(args);
    expect(histogram).toMatchObject({ facets, country: 'DE' });
    expect(histogram).not.toHaveProperty('page');
  });
});

describe('useSessionsAlertFilters', () => {
  it('supports multiple values and exclusions, but not an encoded entry page', () => {
    mockQuery({ facets });
    const { result, rerender } = renderHook(() => useSessionsAlertFilters());
    expect(result.current).toEqual({ filters: { browser }, hasUnsupportedFilters: false });

    mockQuery({ ...encodeSessionFacets({ browser, entryPage: [{ value: '/', exclude: true }] }) });
    rerender();
    expect(result.current).toEqual({ filters: { browser }, hasUnsupportedFilters: true });
  });

  it('maps the browser, OS and country facets to alert filters', () => {
    mockQuery({ browser: 'Chrome', os: 'macOS', country: 'DE' });

    const { result } = renderHook(() => useSessionsAlertFilters());

    expect(useParams).toHaveBeenCalledWith('/{serviceName}/sessions', true);
    expect(result.current).toEqual({
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        os: [{ value: 'macOS', exclude: false }],
        country: [{ value: 'DE', exclude: false }],
      },
      hasUnsupportedFilters: false,
    });
  });

  it('flags a search or filter alert rules cannot apply', () => {
    mockQuery({ browser: 'Chrome', search: 'checkout', withReplay: true });

    const { result } = renderHook(() => useSessionsAlertFilters());

    expect(result.current).toEqual({
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      hasUnsupportedFilters: true,
    });
  });

  it('has no filters off the Sessions tab', () => {
    mockQuery(undefined);

    const { result } = renderHook(() => useSessionsAlertFilters());

    expect(result.current).toEqual({ filters: {}, hasUnsupportedFilters: false });
  });
});
