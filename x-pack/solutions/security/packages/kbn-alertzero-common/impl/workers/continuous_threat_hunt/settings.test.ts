/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID } from '../../../constants';
import {
  createDefaultWorkerSettings,
  getAllowedAutonomyLevels,
  getCompleteWorkerSettingsSchema,
} from '../../worker_settings';
import { formatWorkerSettingsIssues } from '../../worker_settings/contract';

const issuesOf = (workerId: string, candidate: unknown): string => {
  const result = getCompleteWorkerSettingsSchema(workerId).safeParse(candidate);
  if (result.success) {
    throw new Error('Expected the candidate to be rejected');
  }
  return formatWorkerSettingsIssues(result.error);
};

describe('Continuous Threat Hunt settings', () => {
  it('gives Continuous Threat Hunt a 4h schedule and no extras: only autonomy and schedule are configurable', () => {
    expect(
      createDefaultWorkerSettings(SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID)
    ).toEqual({
      workerId: SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
      autonomy: 'manual',
      scheduleInterval: '4h',
    });
  });

  it('allows only Manual autonomy for Continuous Threat Hunt', () => {
    expect(getAllowedAutonomyLevels(SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID)).toEqual(
      ['manual']
    );
  });

  it('rejects Assisted autonomy for Continuous Threat Hunt', () => {
    expect(
      issuesOf(SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID, {
        workerId: SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
        autonomy: 'assisted',
        scheduleInterval: '4h',
      })
    ).toContain('autonomy');
  });

  it('rejects an extras field on Continuous Threat Hunt, which owns no dials', () => {
    expect(
      issuesOf(SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID, {
        workerId: SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
        autonomy: 'manual',
        scheduleInterval: '4h',
        extras: { tier2When: 'always' },
      })
    ).toMatch(/extras/);
  });
});
