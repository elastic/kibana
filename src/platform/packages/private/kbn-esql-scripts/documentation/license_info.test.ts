/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  aggregateLicensesFromSignatures,
  getLicenseInfoForCommand,
  getLicenseInfoForFunctions,
} from './license_info';

describe('aggregateLicensesFromSignatures', () => {
  test('groups the parameter types by license and skips signatures without one', () => {
    const result = aggregateLicensesFromSignatures([
      {
        license: 'gold',
        params: [{ type: 'string' }, { type: 'number' }],
      },
      { license: 'gold', params: [{ type: 'boolean' }, {}] },
      { license: 'platinum', params: [{ type: 'string' }] },
      { license: 'enterprise', params: [] },
      { params: [{ type: 'keyword' }] },
    ]);

    expect(result).toEqual(
      new Map([
        ['gold', new Set(['string', 'number', 'boolean'])],
        ['platinum', new Set(['string'])],
        ['enterprise', new Set()],
      ])
    );
  });
});

describe('getLicenseInfoForFunctions', () => {
  test('returns the top-level license over the signature licenses', () => {
    expect(
      getLicenseInfoForFunctions({
        license: 'PLATINUM',
        signatures: [{ license: 'gold', params: [{ type: 'string' }] }],
      })
    ).toEqual({
      licenses: [{ name: 'platinum', isSignatureSpecific: false, paramsWithLicense: [] }],
      hasMultipleLicenses: false,
    });
  });

  test('returns the signature licenses with the parameter types that need them', () => {
    expect(
      getLicenseInfoForFunctions({
        signatures: [
          { license: 'GOLD', params: [{ type: 'string' }] },
          { license: 'ENTERPRISE', params: [] },
        ],
      })
    ).toEqual({
      licenses: [
        { name: 'gold', isSignatureSpecific: true, paramsWithLicense: ['string'] },
        { name: 'enterprise', isSignatureSpecific: false, paramsWithLicense: [] },
      ],
      hasMultipleLicenses: true,
    });
  });

  test('returns undefined when no license exists', () => {
    expect(getLicenseInfoForFunctions({ signatures: [{ params: [] }] })).toBeUndefined();
  });
});

describe('getLicenseInfoForCommand', () => {
  test('returns the lowercased license, or undefined without one', () => {
    expect(getLicenseInfoForCommand('ENTERPRISE')).toEqual({
      licenses: [{ name: 'enterprise' }],
      hasMultipleLicenses: false,
    });
    expect(getLicenseInfoForCommand(undefined)).toBeUndefined();
  });
});
