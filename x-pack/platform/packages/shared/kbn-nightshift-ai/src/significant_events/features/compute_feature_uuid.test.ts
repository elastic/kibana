/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeFeatureSlugForMatching } from '@kbn/significant-events-schema';
import { computeFeatureUuid } from './compute_feature_uuid';

describe('computeFeatureUuid', () => {
  it('keeps matching normalization out of UUID generation', () => {
    const canonical = { id: 'okta', source_id: 'logs.test' };
    const versioned = { id: 'okta-3.15.0', source_id: 'logs.test' };

    expect(normalizeFeatureSlugForMatching(versioned.id)).toBe(canonical.id);
    expect(computeFeatureUuid(versioned)).not.toBe(computeFeatureUuid(canonical));
  });

  // Fixed values were generated with object-hash 3.0.0. Stored feature documents use these IDs.
  it.each([
    [{ id: 'okta', source_id: 'logs.otel' }, 'e6ee6f39-8368-578f-9561-8f332c094412'],
    [{ id: '  OKTA ', source_id: 'logs.otel' }, 'e6ee6f39-8368-578f-9561-8f332c094412'],
    [{ id: 'payment-service_é😀', source_id: 'logs-ecs' }, 'ea0cc33b-fd6c-59e7-bd27-40bf2d6eec75'],
  ])('keeps the stored uuid for %j', (feature, expected) => {
    expect(computeFeatureUuid(feature)).toBe(expected);
  });
});
