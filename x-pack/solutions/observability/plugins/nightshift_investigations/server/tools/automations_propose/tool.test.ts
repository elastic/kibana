/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { setupOwnership } from '../../ownership/ownership_test_utils';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';
import {
  AGENT_SUGGESTED_TAG,
  AUTOMATIONS_PROPOSE_TOOL_ID,
  createAutomationsProposeTool,
} from './tool';

const request = httpServerMock.createKibanaRequest();

const setup = async ({
  existing = [],
  workflowValid = true,
}: { existing?: NightshiftAutomationAttributes[]; workflowValid?: boolean } = {}) => {
  const { client } = setupOwnership();
  await client.upsertTeam(request, undefined, { name: 'Actionable Observability' });

  const stored = new Map<string, NightshiftAutomationAttributes>(
    existing.map((attrs, index) => [`old${index}`, attrs])
  );
  let next = 0;
  const soClient = {
    find: async () => ({
      total: stored.size,
      saved_objects: [...stored].map(([id, attributes]) => ({ id, attributes })),
    }),
    create: async (_type: string, attributes: NightshiftAutomationAttributes) => {
      const id = `new${next++}`;
      stored.set(id, attributes);
      return { id, attributes };
    },
    update: async (_type: string, id: string, patch: Partial<NightshiftAutomationAttributes>) => {
      stored.set(id, { ...stored.get(id)!, ...patch });
      return { id };
    },
    delete: async (_type: string, id: string) => {
      stored.delete(id);
    },
  };
  const workflows: string[] = [];
  const workflowsManagement = {
    management: {
      validateWorkflow: async () => ({ valid: true, diagnostics: [] }),
      createWorkflow: async ({ yaml }: { yaml: string }) => {
        workflows.push(yaml);
        return { id: 'workflow-1', valid: workflowValid };
      },
      deleteWorkflows: async () => ({ failures: [] }),
    },
  };
  const tool = createAutomationsProposeTool({
    getOwnership: () => client,
    getAutomationsSoClient: () => soClient as never,
    getWorkflowsManagement: () => workflowsManagement as never,
    getSpaceId: () => 'default',
    getInvestigatorServiceAccountService: () =>
      ({ resolveAutomationRunAs: async () => 'kibana/nightshift_automations' }) as never,
    isUniversalAlertingAvailable: () => true,
    getSlackChannelBindingChecker: () => undefined,
    logger: loggingSystemMock.createLogger(),
  });
  const call = async (input: Record<string, unknown>) => {
    const { results } = (await tool.handler(
      {
        name: 'Checkout alerts',
        team: 'Actionable Observability',
        trigger: { kind: 'alert', ruleNameContains: 'checkout', externalOnly: true },
        instructions: 'Investigate the alert and summarise the likely cause.',
        ...input,
      } as never,
      { request } as never
    )) as { results: Array<{ type: string; data: any }> };
    return results[0];
  };
  return { call, stored, workflows };
};

describe('automations propose tool', () => {
  it('has the allow-listed id', () => {
    expect(AUTOMATIONS_PROPOSE_TOOL_ID).toBe('platform.nightshift.automations.propose');
  });

  it('creates a disabled, tagged automation for the team and returns its page', async () => {
    const { call, stored, workflows } = await setup();

    const result = await call({});

    expect(result.data).toMatchObject({
      id: 'new0',
      enabled: false,
      team: 'actionable-observability',
      path: '/app/nightshift/automations?team=actionable-observability',
    });
    expect(stored.get('new0')).toMatchObject({
      name: 'Checkout alerts',
      isEnabled: false,
      tags: [AGENT_SUGGESTED_TAG],
      teams: ['actionable-observability'],
      workflowId: 'workflow-1',
      trigger: {
        rows: [
          {
            kind: 'alert',
            ruleNamePattern: 'checkout',
            alertSources: ['external'],
          },
        ],
      },
      execution: { promptTemplate: 'Investigate the alert and summarise the likely cause.' },
    });
    expect(workflows).toHaveLength(1);
  });

  it('creates a scheduled automation', async () => {
    const { call, stored } = await setup();

    await call({ trigger: { kind: 'schedule', schedulePreset: 'weekly', time: '08:30' } });

    expect(stored.get('new0')?.trigger.rows[0]).toEqual({
      kind: 'schedule',
      schedulePreset: 'weekly',
      time: '08:30',
      daysOfWeek: [1],
    });
    expect(stored.get('new0')?.isEnabled).toBe(false);
  });

  it('refuses an unknown team and creates nothing', async () => {
    const { call, stored } = await setup();

    const result = await call({ team: 'Nobody' });

    expect(result.type).toBe('error');
    expect(JSON.stringify(result)).toContain('Actionable Observability');
    expect(stored.size).toBe(0);
  });

  it('refuses a name the team already has, but allows it for another team', async () => {
    const existing = {
      name: 'checkout alerts',
      teams: ['actionable-observability'],
      automationType: 'custom' as const,
      isEnabled: true,
      trigger: { rows: [{ kind: 'alert' as const }] },
      execution: {},
      completions: [],
      runtime: {},
      createdAt: '',
      updatedAt: '',
    };
    const { call, stored } = await setup({ existing: [existing] });

    expect((await call({})).type).toBe('error');
    expect(stored.size).toBe(1);
    expect(stored.get('old0')?.isEnabled).toBe(true);
  });

  it('rolls back when the workflow is not valid', async () => {
    const { call, stored } = await setup({ workflowValid: false });

    expect((await call({})).type).toBe('error');
    expect(stored.size).toBe(0);
  });
});
