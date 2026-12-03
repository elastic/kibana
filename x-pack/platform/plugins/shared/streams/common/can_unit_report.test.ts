/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { canUnitReport } from './can_unit_report';

const unitWith = (...types: string[]): StreamsUnit.Configuration =>
  ({
    sources: [],
    destinations: types.map((type, index) => ({ id: `destination-${index}`, type })),
    pipelines: [],
  }) as unknown as StreamsUnit.Configuration;

describe('canUnitReport', () => {
  it('is true for a local Elasticsearch destination', () => {
    expect(canUnitReport(unitWith('elasticsearch'))).toBe(true);
  });

  it('is true when a local Elasticsearch destination is among others', () => {
    expect(canUnitReport(unitWith('s3', 'remote_elasticsearch', 'elasticsearch'))).toBe(true);
  });

  it.each(['remote_elasticsearch', 's3', 'view'])('is false for a %s destination only', (type) => {
    expect(canUnitReport(unitWith(type))).toBe(false);
  });

  it('is false with no destinations', () => {
    expect(canUnitReport(unitWith())).toBe(false);
    expect(
      canUnitReport({ sources: [], pipelines: [] } as unknown as StreamsUnit.Configuration)
    ).toBe(false);
  });

  it('is false, without throwing, for a malformed unit', () => {
    const malformed = (destinations: unknown) =>
      ({ destinations }) as unknown as StreamsUnit.Configuration;

    expect(canUnitReport(undefined)).toBe(false);
    expect(canUnitReport(malformed('elasticsearch'))).toBe(false);
    expect(canUnitReport(malformed({ type: 'elasticsearch' }))).toBe(false);
    expect(canUnitReport(malformed([null, 'elasticsearch', 7, [], { type: 1 }, {}]))).toBe(false);
  });
});
