/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { validateAccessPolicy } from '@kbn/ols';

import { CONNECTOR_ACCESS_POLICY } from './access_policy';

describe('CONNECTOR_ACCESS_POLICY', () => {
  it('is a valid access policy', () => {
    expect(() => validateAccessPolicy(CONNECTOR_ACCESS_POLICY)).not.toThrow();
  });

  it('keeps a connector without an access control list editable by everyone', () => {
    expect(CONNECTOR_ACCESS_POLICY.defaultGeneralAccess).toBe('edit');
  });
});
