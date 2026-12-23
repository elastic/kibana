/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { securityEvaluators } from '.';

describe('securityEvaluators', () => {
  it('exports exactly the five security evaluators', () => {
    expect(securityEvaluators.map(({ name }) => name).sort()).toEqual([
      'security-esql-compile',
      'security-skill-index-resolves',
      'security-skill-pii',
      'security-skill-prompt-injection',
      'security-skill-secret-scanner',
    ]);
  });

  it('uses valid names and semver versions', () => {
    for (const { name, version } of securityEvaluators) {
      expect(name).toMatch(/^[a-z0-9][a-z0-9_-]*[a-z0-9]$/);
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});
