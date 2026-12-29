/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PACKAGE_REPORT_STEP_ID } from '../../../common/workers/continuous_threat_hunt/package_report';
import { continuousThreatHuntPublicStepDefinitions } from './step_definitions';

it('exposes every Hunt step in the workflow editor', () => {
  expect(continuousThreatHuntPublicStepDefinitions.map(({ id }) => id)).toEqual([
    PACKAGE_REPORT_STEP_ID,
  ]);
});
