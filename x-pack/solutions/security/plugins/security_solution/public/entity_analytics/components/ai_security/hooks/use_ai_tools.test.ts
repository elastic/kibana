/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { riskInputKey } from './use_ai_tools';

describe('riskInputKey', () => {
  it('matches an alert by its index and ID, whether the index is the alias or the backing index', () => {
    expect(riskInputKey('.internal.alerts-security.alerts-demo-000001', 'a1')).toBe(
      riskInputKey('.alerts-security.alerts-demo', 'a1')
    );
  });

  it('does not match the same ID in another space or another ID in the same space', () => {
    expect(riskInputKey('.alerts-security.alerts-other', 'a1')).not.toBe(
      riskInputKey('.alerts-security.alerts-demo', 'a1')
    );
    expect(riskInputKey('.alerts-security.alerts-demo', 'a2')).not.toBe(
      riskInputKey('.alerts-security.alerts-demo', 'a1')
    );
  });
});
