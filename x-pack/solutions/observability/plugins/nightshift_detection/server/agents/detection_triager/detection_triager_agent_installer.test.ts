/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { AgentAccessControlMode, SYSTEM_USER_ID } from '@kbn/agent-builder-common';
import { httpServerMock } from '@kbn/core/server/mocks';
import { createNightshiftSpaceGate } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID } from '../../../common/constants';
import { DetectionTriagerAgentInstaller } from './detection_triager_agent_installer';

const createInstaller = (ensure: jest.Mock) => {
  const installer = new DetectionTriagerAgentInstaller(createNightshiftSpaceGate());
  installer.set({
    agentBuilder: { agents: { ensure } } as unknown as AgentBuilderPluginStart,
    availability: { cacheMode: 'space', handler: jest.fn() },
  });
  return installer;
};

describe('DetectionTriagerAgentInstaller', () => {
  it.each([
    {
      mode: AgentAccessControlMode.Shared,
      editor: SYSTEM_USER_ID,
      existingAccount: undefined,
      allowed: true,
    },
    {
      mode: AgentAccessControlMode.Public,
      editor: SYSTEM_USER_ID,
      existingAccount: undefined,
      allowed: false,
    },
    {
      mode: AgentAccessControlMode.Shared,
      editor: 'agent-editor',
      existingAccount: undefined,
      allowed: false,
    },
    {
      mode: AgentAccessControlMode.Public,
      editor: 'admin',
      existingAccount: 'detection-account',
      allowed: true,
    },
  ])(
    'checks $mode profiles last edited by $editor before binding',
    async ({ mode, editor, existingAccount, allowed }) => {
      let binding = existingAccount;
      const installer = new DetectionTriagerAgentInstaller(createNightshiftSpaceGate());
      installer.set({
        agentBuilder: {
          agents: {
            ensure: async () => {},
            getRegistry: async () => ({
              get: async () => ({
                type: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
                service_account_id: existingAccount,
                created_by: { username: SYSTEM_USER_ID },
                updated_by: { username: editor },
                access_control: { access_mode: mode, entries: [] },
              }),
              setServiceAccount: async (_id: string, serviceAccountId: string) => {
                binding = serviceAccountId;
              },
            }),
          },
        } as unknown as AgentBuilderPluginStart,
        availability: { cacheMode: 'space', handler: jest.fn() },
      });

      const result = installer.bind({
        request: httpServerMock.createKibanaRequest(),
        spaceId: 'default',
        serviceAccountId: 'detection-account',
      });

      if (allowed) {
        await result;
        expect(binding).toBe('detection-account');
      } else {
        await expect(result).rejects.toMatchObject({ statusCode: 409 });
        expect(binding).toBeUndefined();
      }
    }
  );

  it('shares one install among the runs that ask at the same time', async () => {
    const ensure = jest.fn().mockResolvedValue(undefined);
    const installer = createInstaller(ensure);

    await Promise.all([installer.ensure('default'), installer.ensure('default')]);

    expect(ensure).toHaveBeenCalledTimes(1);
    expect(ensure).toHaveBeenCalledWith(expect.objectContaining({ spaceId: 'default' }));
  });

  it('checks again once an install has finished, so a deleted agent comes back', async () => {
    const ensure = jest.fn().mockResolvedValue(undefined);
    const installer = createInstaller(ensure);

    await installer.ensure('default');
    await installer.ensure('default');

    expect(ensure).toHaveBeenCalledTimes(2);
  });

  it('tries again after a failed install', async () => {
    const ensure = jest
      .fn()
      .mockRejectedValueOnce(new Error('index unavailable'))
      .mockResolvedValue(undefined);
    const installer = createInstaller(ensure);

    await expect(installer.ensure('default')).rejects.toThrow('index unavailable');
    await installer.ensure('default');

    expect(ensure).toHaveBeenCalledTimes(2);
  });

  it('refuses before start, when Agent Builder has not been set', async () => {
    const installer = new DetectionTriagerAgentInstaller(createNightshiftSpaceGate());

    await expect(installer.ensure('default')).rejects.toMatchObject({ statusCode: 503 });
  });
});
