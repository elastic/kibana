/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { encode } from '@kbn/rison';
import { FILTERS_PARAM_MAX_LENGTH } from '../../common/filters_param';
import { mobileFiltersParam, type MobileFilters } from '../../common/mobile/mobile_filters';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useKibanaServices } from './use_kibana_services';
import { useMobileFilters } from './use_mobile_filters';
import { useUpdateUrlQuery } from './use_update_url_query';

jest.mock('./use_digital_experience_params');
jest.mock('./use_kibana_services');
jest.mock('./use_update_url_query');

const updateUrlQuery = jest.fn();
const addWarning = jest.fn();
const include = (value: string) => [{ value, exclude: false }];

const mockQuery = (query: { mobileFilters?: string }) =>
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    path: { serviceName: 'shop-mobile' },
    query,
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
  jest.mocked(useKibanaServices).mockReturnValue({
    notifications: { toasts: { addWarning } },
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('useMobileFilters', () => {
  it("reads the page's filters from `mobileFilters`, and writes them there", () => {
    const filters: MobileFilters = { osVersion: include('iOS 18') };
    mockQuery({ mobileFilters: mobileFiltersParam.encode(filters) });

    const { result } = renderHook(() => useMobileFilters());

    expect(useDigitalExperienceParams).toHaveBeenCalledWith('/{serviceName}');
    expect(result.current.filters).toEqual(filters);
    expect(result.current.param).toBe(mobileFiltersParam.encode(filters));
    result.current.setFilter('network', include('wifi'));
    expect(updateUrlQuery).toHaveBeenCalledWith({
      mobileFilters: mobileFiltersParam.encode({ ...filters, network: include('wifi') }),
    });
  });

  it("warns, and keeps the URL's filters, when a selection is too long for the param", () => {
    mockQuery({ mobileFilters: mobileFiltersParam.encode({ os: include('iOS') }) });
    const { result } = renderHook(() => useMobileFilters());

    // Each value is within its own limit, but together they're past the param's
    const releases = Array.from({ length: 8 }, (_, index) => ({
      value: `${index}`.repeat(1024),
      exclude: false,
    }));
    result.current.setFilter('release', releases);

    expect(updateUrlQuery).not.toHaveBeenCalled();
    expect(addWarning).toHaveBeenCalledWith(
      expect.objectContaining({ title: "The filters weren't changed" })
    );
  });

  it('sends a valid URL param as it is when writing it out would make it too long for the routes', () => {
    // `meta` without the optional `negate`, `disabled` and `alias`, which the written param has.
    const compact = (last: string) =>
      encode([
        {
          meta: {
            key: 'release',
            type: 'phrases',
            params: [...Array.from({ length: 8 }, (_, index) => `${index}`.repeat(1000)), last],
          },
        },
      ]);
    const raw = compact('8'.repeat(FILTERS_PARAM_MAX_LENGTH - compact('').length - 10));
    mockQuery({ mobileFilters: raw });

    const { result } = renderHook(() => useMobileFilters());

    expect(raw.length).toBeLessThanOrEqual(FILTERS_PARAM_MAX_LENGTH);
    expect(mobileFiltersParam.encode(result.current.filters)?.length).toBeGreaterThan(
      FILTERS_PARAM_MAX_LENGTH
    );
    expect(result.current.filters.release).toHaveLength(9);
    expect(result.current.param).toBe(raw);
  });

  it('takes a value off a valid URL param whose written-out form is too long, as it is written', () => {
    const LONG_RELEASES = Array.from({ length: 8 }, (_, index) => `${index}`.repeat(1000));
    const compact = (releases: string[]) =>
      encode([{ meta: { key: 'release', type: 'phrases', params: releases } }]);
    const last = '8'.repeat(
      FILTERS_PARAM_MAX_LENGTH - compact([...LONG_RELEASES, 'a', '']).length - 10
    );
    const raw = compact([...LONG_RELEASES, 'a', last]);
    mockQuery({ mobileFilters: raw });
    const { result } = renderHook(() => useMobileFilters());
    const remaining = result.current.filters.release?.filter(({ value }) => value !== 'a') ?? [];

    expect(mobileFiltersParam.encode({ release: remaining })?.length).toBeGreaterThan(
      FILTERS_PARAM_MAX_LENGTH
    );
    result.current.setFilter('release', remaining);

    expect(addWarning).not.toHaveBeenCalled();
    expect(updateUrlQuery).toHaveBeenCalledWith({
      mobileFilters: compact([...LONG_RELEASES, last]),
    });
  });

  it('writes nothing when a change leaves the filters as they are, so Back never repeats them', () => {
    mockQuery({ mobileFilters: mobileFiltersParam.encode({ os: include('iOS') }) });
    const { result } = renderHook(() => useMobileFilters());

    result.current.setFilter('os', include('iOS'));
    result.current.setFilter('release', []);

    expect(updateUrlQuery).not.toHaveBeenCalled();
  });

  it('warns that a filter takes at most 10 values, rather than that it is too long', () => {
    mockQuery({});
    const { result } = renderHook(() => useMobileFilters());

    result.current.setFilter(
      'release',
      Array.from({ length: 11 }, (_, index) => ({ value: `1.${index}`, exclude: false }))
    );

    expect(updateUrlQuery).not.toHaveBeenCalled();
    expect(addWarning).toHaveBeenCalledWith({
      title: "The filters weren't changed",
      text: 'A filter takes at most 10 values. Remove a value before adding another.',
    });
  });
});
