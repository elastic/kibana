/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { mobileFiltersParam, type MobileFilters } from '../../common/mobile/mobile_filters';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useLegacyMobileFiltersRedirect, useMobileFilters } from './use_mobile_filters';
import { useUpdateUrlQuery } from './use_update_url_query';

jest.mock('./use_digital_experience_params');
jest.mock('./use_update_url_query');

const updateUrlQuery = jest.fn();
const include = (value: string) => [{ value, exclude: false }];

const mockQuery = (query: { mobileFilters?: string; osName?: string; release?: string }) =>
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    path: { serviceName: 'shop-mobile' },
    query,
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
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

  it('counts the OS and release of an older URL before the redirect moves them', () => {
    mockQuery({
      mobileFilters: mobileFiltersParam.encode({ network: include('cell') }),
      osName: 'iOS',
      release: '2.0.0',
    });

    const { result } = renderHook(() => useMobileFilters());

    const filters: MobileFilters = {
      network: include('cell'),
      os: include('iOS'),
      release: include('2.0.0'),
    };
    expect(result.current.filters).toEqual(filters);
    expect(result.current.param).toBe(mobileFiltersParam.encode(filters));
  });
});

describe('useLegacyMobileFiltersRedirect', () => {
  it('does nothing for a URL without the older OS and release', () => {
    mockQuery({ mobileFilters: mobileFiltersParam.encode({ os: include('iOS') }) });

    renderHook(() => useLegacyMobileFiltersRedirect());

    expect(updateUrlQuery).not.toHaveBeenCalled();
  });

  it('moves the OS and release into the filters, replacing the history entry', () => {
    mockQuery({
      mobileFilters: mobileFiltersParam.encode({ network: include('cell') }),
      osName: 'iOS',
      release: '2.0.0',
    });

    renderHook(() => useLegacyMobileFiltersRedirect());

    expect(updateUrlQuery).toHaveBeenCalledTimes(1);
    expect(updateUrlQuery).toHaveBeenCalledWith(
      {
        mobileFilters: mobileFiltersParam.encode({
          network: include('cell'),
          os: include('iOS'),
          release: include('2.0.0'),
        }),
      },
      { replace: true, remove: ['osName', 'release'] }
    );
  });
});
