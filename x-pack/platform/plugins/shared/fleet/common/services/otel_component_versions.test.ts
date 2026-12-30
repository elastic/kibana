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
  supportsOtelFeature,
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
    expect(getPatchVariantVersions()).toEqual(['8.19.20', '9.3.6', '9.4.3', '9.4.6', '9.5.2']);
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

describe('supportsOtelFeature', () => {
  const featureVersions = {
    feature: ['8.19.20', '9.4.6', '9.5.2', '9.6.0'],
    other: [] as string[],
  };

  it.each([
    ['8.19.19', false],
    ['8.19.20', true],
    ['9.0.0', false],
    ['9.3.9', false],
    ['9.4.5', false],
    ['9.4.6', true],
    ['9.4.8', true],
    ['9.5.1', false],
    ['9.5.2', true],
    ['9.6.0', true],
    ['9.6.0-SNAPSHOT', true],
    ['9.7.0', true],
    ['10.0.0', true],
  ])('for an agent on %s is %s', (agentVersion, expected) => {
    expect(supportsOtelFeature('feature', agentVersion, featureVersions)).toBe(expected);
  });

  it('is false without an agent version', () => {
    expect(supportsOtelFeature('feature', undefined, featureVersions)).toBe(false);
  });

  it('is false for a feature without versions', () => {
    expect(supportsOtelFeature('other', '9.7.0', featureVersions)).toBe(false);
  });

  it('accepts every feature of the default table on 9.6.0', () => {
    for (const feature of [
      'retry_on_document_status',
      'bulk_response_filter_path',
      'suppress_conflict_errors',
      'sending_queue_batch_sizer',
      'include_source_on_error',
      'logs_dynamic_pipeline',
      'azure_auth',
    ] as const) {
      expect(supportsOtelFeature(feature, '9.6.0')).toBe(true);
    }
  });
});
