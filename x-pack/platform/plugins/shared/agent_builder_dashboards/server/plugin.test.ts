/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { AgentBuilderDashboardsPlugin } from './plugin';

const setupPlugin = (coreSetup = coreMock.createSetup()) => {
  const registerAttachmentType = jest.fn<void, [AttachmentTypeDefinition]>();
  const registerSkill = jest.fn();

  const plugin = new AgentBuilderDashboardsPlugin(coreMock.createPluginInitializerContext());

  plugin.setup(
    coreSetup as never,
    {
      agentBuilder: {
        attachments: { registerType: registerAttachmentType },
        skills: { register: registerSkill },
      },
    } as never
  );

  return { registerAttachmentType, registerSkill };
};

describe('AgentBuilderDashboardsPlugin', () => {
  it('registers the dashboard attachment type and skill', () => {
    const { registerAttachmentType, registerSkill } = setupPlugin();

    expect(registerAttachmentType).toHaveBeenCalledTimes(1);
    expect(registerSkill).toHaveBeenCalledTimes(1);
    expect(registerSkill).toHaveBeenCalledWith(expect.objectContaining({ id: 'dashboards' }));
  });

  it('reads referenced dashboards the way the Dashboard app loads them', async () => {
    const read = jest.fn().mockResolvedValue({
      id: 'dashboard-1',
      data: { title: 'System Overview', panels: [] },
      meta: { outcome: 'exactMatch', version: 'v1' },
    });
    const { registerAttachmentType } = setupPlugin(
      coreMock.createSetup({ pluginStartDeps: { dashboard: { client: { read } } } })
    );
    const [[attachmentType]] = registerAttachmentType.mock.calls;
    const savedObjectsClient = savedObjectsClientMock.create();
    const attachmentContext = { request: {} as never, spaceId: 'default', savedObjectsClient };

    await attachmentType.resolve?.('dashboard-1', attachmentContext);
    await attachmentType.isStale?.(
      { origin: 'dashboard-1', origin_snapshot_at: '2025-01-01T00:00:00.000Z' } as never,
      attachmentContext
    );

    const expectedReadArgs = [savedObjectsClient, 'dashboard-1', { isDashboardAppRequest: true }];
    expect(read.mock.calls).toEqual([expectedReadArgs, expectedReadArgs]);
  });
});
