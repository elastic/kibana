/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_RESOURCES_VERSION_MAJOR } from '../../../../common/constants';
import { DATED_SLI_INDICES_BY_MAJOR_VERSION, parseDatedSliIndex } from './sli_indices';

describe('DATED_SLI_INDICES_BY_MAJOR_VERSION', () => {
  it('covers the current resources major version', () => {
    expect(DATED_SLI_INDICES_BY_MAJOR_VERSION.has(SLO_RESOURCES_VERSION_MAJOR)).toBe(true);
  });
});

describe('parseDatedSliIndex', () => {
  it.each([
    ['.slo-observability.sli-v3.6.2026-11-15', 3.6, '2026-11-15T00:00:00.000Z'],
    ['.slo-observability.sli-v3.5.2026-11-01', 3.5, '2026-11-01T00:00:00.000Z'],
    ['.slo-observability.sli-v3.2026-10-01', 3, '2026-10-01T00:00:00.000Z'],
  ])('reads the version and start of %s', (index, version, start) => {
    expect(parseDatedSliIndex(index)).toEqual({ version, start: new Date(start) });
  });

  it.each([
    '.slo-observability.sli-v3.6',
    '.slo-observability.sli-v3.6.2026-02-30',
    '.slo-observability.summary-v3.6.2026-11-15',
    '.slo-observability.sli-v2.2026-11-15',
  ])('ignores %s', (index) => {
    expect(parseDatedSliIndex(index)).toBeUndefined();
  });
});
