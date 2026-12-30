/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getPatchVariantVersions,
  getPatchVariantVersionsForMinors,
  resolveVariantVersion,
} from './otel_component_versions';

const FEATURE_VERSIONS = {
  featureA: ['9.4.6', '9.5.2', '9.6.0'],
  featureB: ['9.3.6', '9.4.3', '9.5.0'],
  featureC: ['9.10.1'],
};

describe('getPatchVariantVersions', () => {
  it('returns the sorted patch versions, without .0 versions', () => {
    expect(getPatchVariantVersions(FEATURE_VERSIONS)).toEqual([
      '9.3.6',
      '9.4.3',
      '9.4.6',
      '9.5.2',
      '9.10.1',
    ]);
  });

  it('dedupes versions shared by several features', () => {
    expect(getPatchVariantVersions({ a: ['9.4.6'], b: ['9.4.6'] })).toEqual(['9.4.6']);
  });

  it('has patch variants in the default table', () => {
    expect(getPatchVariantVersions()).toEqual(['9.3.6', '9.4.3', '9.4.6', '9.5.2']);
  });
});

describe('getPatchVariantVersionsForMinors', () => {
  it('returns the patch versions of the given minors', () => {
    expect(getPatchVariantVersionsForMinors(['9.4', '9.6'], FEATURE_VERSIONS)).toEqual([
      '9.4.3',
      '9.4.6',
    ]);
  });

  it('does not match a minor by prefix', () => {
    expect(getPatchVariantVersionsForMinors(['9.1'], FEATURE_VERSIONS)).toEqual([]);
  });
});

describe('resolveVariantVersion', () => {
  it.each([
    ['9.4.0', '9.4'],
    ['9.4.2', '9.4'],
    ['9.4.3', '9.4.3'],
    ['9.4.5', '9.4.3'],
    ['9.4.6', '9.4.6'],
    ['9.4.8', '9.4.6'],
    ['9.4.6-SNAPSHOT', '9.4.6'],
    ['9.5.1', '9.5'],
    ['9.5.2', '9.5.2'],
    ['9.6.0', '9.6'],
    ['9.6.3', '9.6'],
    ['9.1.4', '9.1'],
    ['9.10.0', '9.10'],
    ['9.10.1', '9.10.1'],
    ['8.19.20', '8.19'],
  ])('maps %s to %s', (agentVersion, expected) => {
    expect(resolveVariantVersion(agentVersion, FEATURE_VERSIONS)).toBe(expected);
  });

  it('returns null for a version that cannot be parsed', () => {
    expect(resolveVariantVersion('not-a-version', FEATURE_VERSIONS)).toBeNull();
  });
});
