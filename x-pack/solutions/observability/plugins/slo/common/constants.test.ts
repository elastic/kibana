/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getLegacySliRounding,
  getSLIIndexNamePrefix,
  SLI_ROUTING_PIPELINE_NAME,
} from './constants';

describe('SLI routing constants', () => {
  it('scopes the routing pipeline to the major resources version', () => {
    expect(SLI_ROUTING_PIPELINE_NAME).toBe('.slo-observability.sli.routing-v3');
  });

  it.each([
    [3, '.slo-observability.sli-v3.'],
    [3.5, '.slo-observability.sli-v3.5.'],
    [3.6, '.slo-observability.sli-v3.6.'],
  ])('renders the dated index prefix of version %s', (version, prefix) => {
    expect(getSLIIndexNamePrefix(version)).toBe(prefix);
  });

  it.each([
    [3, 'M'],
    [3.2, 'M'],
    [3.5, 'M'],
    [3.6, 'd'],
    [3.7, 'M'],
  ])('returns the legacy rounding of version %s', (version, rounding) => {
    expect(getLegacySliRounding(version)).toBe(rounding);
  });
});
