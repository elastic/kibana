/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RISK_LEVELS } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { EntityRiskLevelsEnum } from './common.gen';

describe('entity risk levels', () => {
  // The graph schema mirrors the levels so shared-common code does not depend on security_solution.
  it('are the same as the risk levels the graph schema accepts', () => {
    expect([...RISK_LEVELS].sort()).toEqual(Object.values(EntityRiskLevelsEnum).sort());
  });
});
