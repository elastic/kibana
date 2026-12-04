/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { overviewFiltersParam } from '../overview_filters_param';
import {
  mobileFiltersParam,
  omitMobileFilters,
  withLegacyMobileFilters,
  type MobileFilters,
} from './mobile_filters';

const include = (...values: string[]) => values.map((value) => ({ value, exclude: false }));
const exclude = (...values: string[]) => values.map((value) => ({ value, exclude: true }));

describe('mobileFiltersParam', () => {
  it('reads back what it writes, for every mobile filter', () => {
    const filters: MobileFilters = {
      os: include('iOS'),
      osVersion: exclude('iOS 17'),
      release: [...include('2.0.0', '1.9.0'), ...exclude('1.0.0')],
      network: include('wifi'),
    };

    const param = mobileFiltersParam.encode(filters);

    expect(mobileFiltersParam.issue(param ?? '')).toBeUndefined();
    expect(mobileFiltersParam.read(param)).toEqual(filters);
  });

  it('writes no param without a value', () => {
    expect(mobileFiltersParam.encode({})).toBeUndefined();
    expect(mobileFiltersParam.encode({ release: [] })).toBeUndefined();
  });

  it("rejects the Overview's filters, which the mobile page doesn't have", () => {
    const param = overviewFiltersParam.encode({ browser: include('Chrome') }) ?? '';

    expect(mobileFiltersParam.issue(param)).toBe(
      'A filter must be on one of the mobile application filters'
    );
  });

  it('bounds each value by what its field can hold', () => {
    const tooLong = (filters: MobileFilters) =>
      mobileFiltersParam.issue(mobileFiltersParam.encode(filters) ?? '');

    expect(tooLong({ os: include('x'.repeat(64)) })).toBeUndefined();
    expect(tooLong({ os: include('x'.repeat(65)) })).toBeDefined();
    expect(tooLong({ osVersion: include('x'.repeat(81)) })).toBeDefined();
    expect(tooLong({ release: include('x'.repeat(1025)) })).toBeDefined();
    expect(tooLong({ network: include('x'.repeat(65)) })).toBeDefined();
  });
});

describe('omitMobileFilters', () => {
  it('drops the named filters and keeps the others', () => {
    expect(
      omitMobileFilters({ os: include('iOS'), release: include('1.0.0') }, ['release'])
    ).toEqual({ os: include('iOS') });
  });
});

describe('withLegacyMobileFilters', () => {
  it('has no param without filters', () => {
    expect(withLegacyMobileFilters(undefined, {})).toBeUndefined();
    expect(withLegacyMobileFilters(undefined, { osName: '', release: '' })).toBeUndefined();
  });

  it('includes the OS name and release of an older link', () => {
    expect(
      mobileFiltersParam.read(
        withLegacyMobileFilters(undefined, { osName: 'Android', release: '4.2.0' })
      )
    ).toEqual({ os: include('Android'), release: include('4.2.0') });
  });

  it('keeps the values a filter of the param already has', () => {
    const raw = mobileFiltersParam.encode({ os: exclude('iPadOS'), network: include('cell') });

    expect(
      mobileFiltersParam.read(withLegacyMobileFilters(raw, { osName: 'iOS', release: '1.0.0' }))
    ).toEqual({ os: exclude('iPadOS'), network: include('cell'), release: include('1.0.0') });
  });

  it("leaves out a value the param can't hold, and keeps the others", () => {
    const raw = mobileFiltersParam.encode({ network: include('wifi') });

    expect(withLegacyMobileFilters(raw, { release: 'x'.repeat(1025) })).toBe(raw);
    expect(
      mobileFiltersParam.read(
        withLegacyMobileFilters(raw, { osName: 'iOS', release: 'x'.repeat(1025) })
      )
    ).toEqual({ os: include('iOS'), network: include('wifi') });
  });

  it('ignores values that are not text, as a stored link can hold any', () => {
    expect(withLegacyMobileFilters(undefined, { osName: 7, release: true })).toBeUndefined();
  });
});
