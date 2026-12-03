/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_RESOURCES_VERSION_MAJOR } from '../../../../common/constants';
import { SLI_INDICES_BY_MAJOR_VERSION } from './sli_indices';

describe('SLI_INDICES_BY_MAJOR_VERSION', () => {
  it('covers the current resources major version', () => {
    expect(SLI_INDICES_BY_MAJOR_VERSION.has(SLO_RESOURCES_VERSION_MAJOR)).toBe(true);
  });
});
