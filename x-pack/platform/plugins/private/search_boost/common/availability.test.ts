/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaSolution } from '@kbn/projects-solutions-groups';
import { isSearchBoostAvailable } from './availability';

describe('isSearchBoostAvailable', () => {
  it('is available in Vector DB projects', () => {
    expect(isSearchBoostAvailable('vectordb')).toBe(true);
  });

  it.each<KibanaSolution>(['search', 'observability', 'security'])(
    'is not available in %s projects',
    (type) => {
      expect(isSearchBoostAvailable(type)).toBe(false);
    }
  );

  it('is not available when there is no project type', () => {
    expect(isSearchBoostAvailable(undefined)).toBe(false);
  });
});
