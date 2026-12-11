/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useParams } from '@kbn/typed-react-router-config';
import { useSessionsAlertFilters } from './use_sessions_list_query';

jest.mock('@kbn/typed-react-router-config', () => ({
  ...jest.requireActual('@kbn/typed-react-router-config'),
  useParams: jest.fn(),
}));

const mockQuery = (query: Record<string, unknown> | undefined) =>
  jest
    .mocked(useParams)
    .mockReturnValue(query ? { path: { serviceName: 'otel-shop' }, query } : undefined);

describe('useSessionsAlertFilters', () => {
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
