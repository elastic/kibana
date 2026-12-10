/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_CAPABILITIES } from '../../../../../../common/entity_analytics/ai_security/sessions/source_capabilities';
import { SOURCE_READERS } from './registry';

describe('source readers', () => {
  it('each declares what its source supplies and cannot supply', () => {
    SOURCE_READERS.forEach(({ source }) => {
      const declared = SOURCE_CAPABILITIES[source];
      expect(declared.supplies.length).toBeGreaterThan(0);
      expect(declared.cannot.length).toBeGreaterThan(0);
    });
  });
});
