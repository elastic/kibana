/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID } from '@kbn/alertzero-common';
import { TRIAGE_GROUPING_KILL_SWITCH } from '../alert_triage/worker_server';
import { MATCH_VALIDATION_FEATURE_FLAG } from '../services/watches/hunt/validation/validate_unlinked_matches';
import { createWorkerFeatureFlagValues, WORKER_SERVER_DEFINITIONS } from '.';

/** The values the plugin reads Worker flags from: every flag a Worker declares. */
const pluginFlagValues = () =>
  createWorkerFeatureFlagValues(
    WORKER_SERVER_DEFINITIONS.flatMap(({ featureFlags = [] }) => featureFlags)
  );

describe('the feature flags AlertZero Workers declare', () => {
  it('include none from the Continuous Threat Hunt Worker', () => {
    const hunt = WORKER_SERVER_DEFINITIONS.find(
      ({ workerId }) => workerId === SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID
    );

    expect(hunt).toBeDefined();
    expect(hunt?.featureFlags ?? []).toEqual([]);
  });

  it('serve a flag a Worker declares and throw for a hunt match validation flag none declares', () => {
    const values = pluginFlagValues();

    expect(values.get(TRIAGE_GROUPING_KILL_SWITCH)).toBe(true);
    expect(() => values.get({ key: MATCH_VALIDATION_FEATURE_FLAG, fallback: true })).toThrow(
      `Feature flag ${MATCH_VALIDATION_FEATURE_FLAG} is not declared by any AlertZero Worker`
    );
  });
});
