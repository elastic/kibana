/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { BehaviorSubject, of } from 'rxjs';
import { createInvestigationAvailability } from './create_investigation_availability';
import { nightshiftSpaceGate } from './lib/assert_nightshift_space';

const request = {} as KibanaRequest;
const getClient = jest.fn();
const getWorkflow = jest.fn();

const availability = createInvestigationAvailability({
  getDeps: () => ({
    featureFlags: {
      getBooleanValue$: jest.fn().mockReturnValue(of(true)),
    } as never,
    agentBuilder: {} as never,
    agenticInvestigations: {} as never,
    proposals: {} as never,
    inference: { getClient } as never,
    logger: { warn: jest.fn() } as never,
    workflowsExtensions: {} as never,
    workflowsManagement: {
      management: { getClient: () => ({ getWorkflow }) },
    } as never,
    isServiceAccountExecutionEnabled: () => true,
  }),
});

const check = (spaceId: string) => availability.handler({ request, spaceId } as never);

beforeEach(() => {
  jest.clearAllMocks();
  getWorkflow.mockResolvedValue({
    definition: { settings: { run_as: 'kibana/nightshift_agent' } },
    enabled: true,
  });
});

it('keeps the agent available when infrastructure exists without probing a model', async () => {
  await expect(check('default')).resolves.toEqual({ status: 'available' });
  expect(getClient).not.toHaveBeenCalled();
});

// Agents set up in a space while the multi-space flag was on stay persisted after it is turned
// off; they must not stay selectable there while Nightshift refuses the space.
it('reports the agent unavailable outside the default space while the multi-space flag is off', async () => {
  await expect(check('marketing')).resolves.toEqual({
    status: 'unavailable',
    reason: 'Nightshift is only available in the "default" space.',
  });
  expect(getWorkflow).not.toHaveBeenCalled();
});

it('reports the agent available in any space once the multi-space flag is on', async () => {
  const multiSpaceEnabled$ = new BehaviorSubject(true);
  nightshiftSpaceGate.followMultiSpaceFlag(multiSpaceEnabled$);

  try {
    await expect(check('marketing')).resolves.toEqual({ status: 'available' });
  } finally {
    multiSpaceEnabled$.next(false);
  }
});
