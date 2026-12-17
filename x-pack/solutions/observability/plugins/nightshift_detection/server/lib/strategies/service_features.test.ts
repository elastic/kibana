/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from '@kbn/significant-events-schema';
import { getServiceName, isServiceFeature } from './service_features';

const createFeature = (overrides: Partial<Feature> = {}): Feature => ({
  id: 'checkout',
  uuid: 'uuid-checkout',
  source_id: 'source-1',
  type: 'entity',
  subtype: 'service',
  title: 'Checkout',
  description: '',
  confidence: 90,
  properties: {},
  ...overrides,
});

describe('isServiceFeature', () => {
  it('accepts an entity with the service subtype, in any case', () => {
    expect(isServiceFeature(createFeature())).toBe(true);
    expect(isServiceFeature(createFeature({ subtype: 'Service' }))).toBe(true);
  });

  it('rejects another type or subtype', () => {
    expect(isServiceFeature(createFeature({ type: 'dependency' }))).toBe(false);
    expect(isServiceFeature(createFeature({ subtype: 'database' }))).toBe(false);
  });

  it("rejects the aggregate of a source's services", () => {
    expect(isServiceFeature(createFeature({ id: 'services:source-1' }))).toBe(false);
  });
});

describe('getServiceName', () => {
  it('prefers the name property', () => {
    expect(getServiceName(createFeature({ properties: { name: 'checkout-api' } }))).toBe(
      'checkout-api'
    );
  });

  it('falls back to the title, then the id', () => {
    expect(getServiceName(createFeature())).toBe('Checkout');
    expect(getServiceName(createFeature({ title: '' }))).toBe('checkout');
  });

  it('ignores a name that is not a non-empty string', () => {
    expect(getServiceName(createFeature({ properties: { name: '' } }))).toBe('Checkout');
    expect(getServiceName(createFeature({ properties: { name: 42 } }))).toBe('Checkout');
  });
});
