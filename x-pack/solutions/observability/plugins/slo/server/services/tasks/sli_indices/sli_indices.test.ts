/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_RESOURCES_VERSION_MAJOR } from '../../../../common/constants';
import { SLI_INDICES_BY_MAJOR_VERSION, isOldSliBaseIndex } from './sli_indices';

describe('SLI_INDICES_BY_MAJOR_VERSION', () => {
  it('covers the current resources major version', () => {
    expect(SLI_INDICES_BY_MAJOR_VERSION.has(SLO_RESOURCES_VERSION_MAJOR)).toBe(true);
  });
});

describe('isOldSliBaseIndex', () => {
  // Also proves that SLI_DESTINATION_INDEX_NAME matches the base index regex: otherwise no index is old.
  it.each(['.slo-observability.sli-v3', '.slo-observability.sli-v3.5'])(
    'is true for the older base index %s',
    (index) => {
      expect(isOldSliBaseIndex(index)).toBe(true);
    }
  );

  it.each([
    '.slo-observability.sli-v3.6',
    // Minor versions compare as integers.
    '.slo-observability.sli-v3.10',
    '.slo-observability.sli-v3.6.2026-01-10',
    '.slo-observability.summary-v3.5',
    '.slo-observability.sli-v2',
    '.slo-observability.sli-v30',
  ])('is false for %s', (index) => {
    expect(isOldSliBaseIndex(index)).toBe(false);
  });
});
