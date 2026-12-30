/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import {
  ENVIRONMENT_ALL_VALUE,
  ENVIRONMENT_NOT_DEFINED_VALUE,
} from '../../../../common/environment_filter_values';
import {
  connectionMapFilters,
  connectionSelectionCondition,
  latencyMapSelectionKuery,
} from './latency_map';

const selection: LatencyMapSelection = {
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-01-01T00:01:00.000Z',
  minDuration: 1_500_000,
  maxDuration: 2_000_001,
};

describe('connectionSelectionCondition', () => {
  it('scopes the source service and one resource', () => {
    expect(connectionSelectionCondition('frontend', ['postgresql'])).toBe(
      'service.name == "frontend" AND span.destination.service.resource == "postgresql"'
    );
  });

  it('lists several resources', () => {
    expect(connectionSelectionCondition('frontend', ['a', 'b'])).toBe(
      'service.name == "frontend" AND span.destination.service.resource IN ("a", "b")'
    );
  });

  it('lists every caller of a service group', () => {
    expect(connectionSelectionCondition('checkout', ['a', 'b'], ['checkout', 'cart'])).toBe(
      'service.name IN ("checkout", "cart") AND span.destination.service.resource IN ("a", "b")'
    );
  });

  it('returns undefined when the edge has no resources', () => {
    expect(connectionSelectionCondition('frontend', [])).toBeUndefined();
  });

  it('escapes quotes and backslashes', () => {
    expect(connectionSelectionCondition('say "hi"', ['a\\b'])).toBe(
      'service.name == "say \\"hi\\"" AND span.destination.service.resource == "a\\\\b"'
    );
  });
});

describe('latencyMapSelectionKuery', () => {
  it('is empty when the map narrows nothing', () => {
    expect(latencyMapSelectionKuery(undefined, false)).toBe('');
  });

  it('bounds the duration in microseconds and keeps a failed outcome', () => {
    expect(latencyMapSelectionKuery({ ...selection, failedOnly: true }, false)).toBe(
      'span.duration.us >= 1500 and span.duration.us < 2001 and event.outcome : "failure"'
    );
  });

  it('rounds a fractional lower bound up so spans below the selection stay out', () => {
    expect(latencyMapSelectionKuery({ ...selection, minDuration: 1_500_001 }, false)).toBe(
      'span.duration.us >= 1501 and span.duration.us < 2001'
    );
  });
});

describe('connectionMapFilters', () => {
  it('keeps span events and a named environment', () => {
    expect(connectionMapFilters('production')).toEqual([
      'processor.event == "span"',
      'service.environment == "production"',
    ]);
  });

  it('adds no environment clause for every environment', () => {
    expect(connectionMapFilters(ENVIRONMENT_ALL_VALUE)).toEqual(['processor.event == "span"']);
    expect(connectionMapFilters('')).toEqual(['processor.event == "span"']);
  });

  it('includes a missing environment', () => {
    expect(connectionMapFilters(ENVIRONMENT_NOT_DEFINED_VALUE)).toEqual([
      'processor.event == "span"',
      `(service.environment == "${ENVIRONMENT_NOT_DEFINED_VALUE}" OR service.environment IS NULL)`,
    ]);
  });
});
