/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { computeDefinitionHash } from './definition_hash';

describe('computeDefinitionHash', () => {
  it('is stable for the same yaml', () => {
    expect(computeDefinitionHash('name: a\nsteps: []')).toBe(
      computeDefinitionHash('name: a\nsteps: []')
    );
  });

  it('changes when any character of the yaml changes', () => {
    expect(computeDefinitionHash('name: a')).not.toBe(computeDefinitionHash('name: b'));
    expect(computeDefinitionHash('name: a')).not.toBe(computeDefinitionHash('name: a '));
  });

  it('is a fixed-length hex digest', () => {
    expect(computeDefinitionHash('')).toMatch(/^[0-9a-f]{64}$/);
  });
});
