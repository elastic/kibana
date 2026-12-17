/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode } from '@kbn/rison';
import { overviewFiltersParam } from '../overview_filters_param';
import {
  mobileFiltersParam,
  omitMobileFilters,
  parseOsMajorVersion,
  toMobileAlertScope,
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
    expect(tooLong({ device: include('x'.repeat(257)) })).toBeDefined();
    expect(tooLong({ country: include('x'.repeat(65)) })).toBeDefined();
  });

  it('bounds values by Unicode code points, as ES|QL LENGTH does', () => {
    const issueOf = (device: string) =>
      mobileFiltersParam.issue(mobileFiltersParam.encode({ device: include(device) }) ?? '');

    expect(issueOf('😀'.repeat(256))).toBeUndefined();
    expect(issueOf('😀'.repeat(257))).toBeDefined();
  });

  it('takes an OS version only as an OS name and a numeric major, as the summaries match it', () => {
    const issueOf = (osVersion: string) =>
      mobileFiltersParam.issue(mobileFiltersParam.encode({ osVersion: include(osVersion) }) ?? '');

    expect(issueOf('iOS 18')).toBeUndefined();
    expect(issueOf('Android TV 12')).toBeUndefined();
    expect(issueOf('Android 16-beta')).toBe(
      'A value of osVersion must be an OS name and a numeric major, e.g. iOS 18'
    );
    expect(issueOf('iOS 18.1')).toBeDefined();
    expect(issueOf('iOS')).toBeDefined();
    expect(
      mobileFiltersParam.read(mobileFiltersParam.encode({ osVersion: exclude('iOS beta') }))
    ).toEqual({});
  });

  it('takes the device and country filters', () => {
    const filters: MobileFilters = { device: include('Pixel 8'), country: exclude('ES') };

    expect(mobileFiltersParam.read(mobileFiltersParam.encode(filters))).toEqual(filters);
  });

  it('keeps the values a selection still has, in the form the param has them', () => {
    // Without the optional `negate`, `disabled` and `alias`, and the included OS split in two
    const raw = encode([
      { meta: { key: 'release', type: 'phrases', params: ['2.0.0', '1.9.0'] } },
      { meta: { key: 'os', type: 'phrase', params: { query: 'iOS' } } },
      { meta: { key: 'os', type: 'phrase', params: { query: 'iPadOS' } } },
      { meta: { key: 'country', type: 'phrase', params: { query: 'ES' }, negate: true } },
    ]);

    expect(mobileFiltersParam.keep(raw, { release: include('1.9.0'), os: include('iPadOS') })).toBe(
      encode([
        { meta: { key: 'release', type: 'phrases', params: ['1.9.0'] } },
        { meta: { key: 'os', type: 'phrase', params: { query: 'iPadOS' } } },
      ])
    );
    // An excluded value is not the included one
    expect(mobileFiltersParam.keep(raw, { country: include('ES') })).toBeUndefined();
  });
});

describe('omitMobileFilters', () => {
  it('drops the named filters and keeps the others', () => {
    expect(
      omitMobileFilters({ os: include('iOS'), release: include('1.0.0') }, ['release'])
    ).toEqual({ os: include('iOS') });
  });
});

describe('parseOsMajorVersion', () => {
  it('splits an option into its OS name and major version', () => {
    expect(parseOsMajorVersion('iOS 18')).toEqual({ osName: 'iOS', major: '18' });
    expect(parseOsMajorVersion('Android TV 12')).toEqual({ osName: 'Android TV', major: '12' });
  });

  it('reads no version without a numeric major', () => {
    expect(parseOsMajorVersion('iOS')).toBeUndefined();
    expect(parseOsMajorVersion('iOS 18.1')).toBeUndefined();
    expect(parseOsMajorVersion(' 18')).toBeUndefined();
  });
});

describe('toMobileAlertScope', () => {
  it('scopes the rule to a single included OS and release', () => {
    expect(toMobileAlertScope({ os: include('iOS'), release: include('2.0.0') })).toEqual({
      osName: 'iOS',
      release: '2.0.0',
      hasUnsupportedFilters: false,
    });
    expect(toMobileAlertScope({})).toEqual({
      osName: undefined,
      release: undefined,
      hasUnsupportedFilters: false,
    });
  });

  it("flags the filters a rule can't apply: several or excluded values, and the other filters", () => {
    expect(toMobileAlertScope({ os: include('iOS', 'iPadOS') })).toEqual({
      osName: undefined,
      release: undefined,
      hasUnsupportedFilters: true,
    });
    expect(toMobileAlertScope({ release: exclude('1.0.0') }).hasUnsupportedFilters).toBe(true);
    expect(toMobileAlertScope({ os: include('iOS'), network: include('wifi') })).toEqual({
      osName: 'iOS',
      release: undefined,
      hasUnsupportedFilters: true,
    });
  });

  it('passes the KQL query on apart from the filters, with the OS and release the rule applies', () => {
    expect(toMobileAlertScope({ os: include('iOS') }, 'device.model : "Pixel 8"')).toEqual({
      osName: 'iOS',
      release: undefined,
      hasUnsupportedFilters: false,
      kuery: 'device.model : "Pixel 8"',
    });
  });
});
