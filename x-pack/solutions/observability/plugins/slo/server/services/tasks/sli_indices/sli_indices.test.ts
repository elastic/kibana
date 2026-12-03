/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_RESOURCES_VERSION_MAJOR } from '../../../../common/constants';
import {
  SLI_INDICES_BY_MAJOR_VERSION,
  compareSliIndexVersions,
  parseSliBaseIndexVersion,
} from './sli_indices';

describe('SLI_INDICES_BY_MAJOR_VERSION', () => {
  it('covers the current resources major version', () => {
    expect(SLI_INDICES_BY_MAJOR_VERSION.has(SLO_RESOURCES_VERSION_MAJOR)).toBe(true);
  });
});

describe('parseSliBaseIndexVersion', () => {
  it.each([
    ['.slo-observability.sli-v3', { major: 3, minor: 0 }],
    ['.slo-observability.sli-v3.6', { major: 3, minor: 6 }],
    ['.slo-observability.sli-v3.10', { major: 3, minor: 10 }],
  ])('parses the version of %s', (index, version) => {
    expect(parseSliBaseIndexVersion(index)).toEqual(version);
  });

  it.each([
    '.slo-observability.sli-v3.6.2026-01-10',
    '.slo-observability.summary-v3.6',
    '.slo-observability.sli-v2',
    '.slo-observability.sli-v30',
  ])('does not parse %s', (index) => {
    expect(parseSliBaseIndexVersion(index)).toBeUndefined();
  });
});

describe('compareSliIndexVersions', () => {
  it('compares the major, then the minor version as integers', () => {
    expect(
      compareSliIndexVersions({ major: 3, minor: 10 }, { major: 3, minor: 6 })
    ).toBeGreaterThan(0);
    expect(compareSliIndexVersions({ major: 3, minor: 5 }, { major: 3, minor: 6 })).toBeLessThan(0);
    expect(compareSliIndexVersions({ major: 2, minor: 9 }, { major: 3, minor: 0 })).toBeLessThan(0);
    expect(compareSliIndexVersions({ major: 3, minor: 6 }, { major: 3, minor: 6 })).toBe(0);
  });
});
