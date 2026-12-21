/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { createNightshiftSpaceGate } from '@kbn/nightshift-shared';
import { installDetectionTriagerAgent } from './install_detection_triager_agent';

describe('installDetectionTriagerAgent', () => {
  it('refuses a space Nightshift does not run in, ensuring nothing', async () => {
    const ensure = jest.fn();
    const agentBuilder = { agents: { ensure } } as unknown as AgentBuilderPluginStart;

    await expect(
      installDetectionTriagerAgent({
        agentBuilder,
        spaceId: 'marketing',
        spaceGate: createNightshiftSpaceGate(),
        availability: { cacheMode: 'space', handler: jest.fn() },
      })
    ).rejects.toThrow(/only available in the "default" space/);
    expect(ensure).not.toHaveBeenCalled();
  });
});
