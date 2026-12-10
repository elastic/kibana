/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type {
  AgentBaseConfiguration,
  AgentConfigContext,
  AgentTypeDefinition,
} from '@kbn/agent-builder-server/agents';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_SANDBOX_MATERIALIZE_WORKSPACE_WORKFLOW_ID,
  getNightshiftBoundHookWorkflowId,
} from '@kbn/workflows/managed';
import type { NightshiftAgentTypeOptions } from '../investigation';
import { getInvestigationAgentType } from '../investigation';
import {
  ASSISTANT_AGENT_NAME,
  ASSISTANT_INSTRUCTIONS,
  NIGHTSHIFT_ASSISTANT_AGENT_TYPE_ID,
  getAssistantAgentType,
  registerAssistantAgentType,
} from '.';

const options: NightshiftAgentTypeOptions = {
  sandboxEnabled: true,
  wikiEnabled: true,
  memoryEnabled: true,
  investigationToolsEnabled: true,
  proposalsEnabled: true,
};

const configurationFor = async (
  definition: AgentTypeDefinition,
  spaceId = 'default'
): Promise<AgentBaseConfiguration> => {
  const { baseConfiguration } = definition;
  if (typeof baseConfiguration !== 'function')
    throw new Error('Expected a per-space configuration');
  return baseConfiguration({ request: httpServerMock.createKibanaRequest(), spaceId });
};

describe('Nightshift assistant agent type', () => {
  it('registers the assistant type', () => {
    const registerType = jest.fn();
    registerAssistantAgentType(
      { agents: { registerType } } as unknown as AgentBuilderPluginSetup,
      options
    );

    expect(registerType).toHaveBeenCalledWith(
      expect.objectContaining({
        id: NIGHTSHIFT_ASSISTANT_AGENT_TYPE_ID,
        name: ASSISTANT_AGENT_NAME,
      })
    );
  });

  it('shares the investigator hooks and connectors, but keeps Agent Builder tools and prompt', async () => {
    const { instructions, ...assistant } = await configurationFor(getAssistantAgentType(options));
    const { instructions: investigatorInstructions, ...investigator } = await configurationFor(
      getInvestigationAgentType({ ...options, decisionTreesEnabled: true })
    );

    expect(instructions).toBe(ASSISTANT_INSTRUCTIONS);
    expect(instructions).not.toBe(investigatorInstructions);
    expect(assistant).toMatchObject({
      connector_ids: [],
      workflow_ids: [
        getNightshiftBoundHookWorkflowId(
          NIGHTSHIFT_BOUND_SANDBOX_MATERIALIZE_WORKSPACE_WORKFLOW_ID,
          'default'
        ),
      ],
      post_execution_workflow_ids: [
        getNightshiftBoundHookWorkflowId(NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID, 'default'),
      ],
    });
    expect(assistant.connector_ids).toEqual(investigator.connector_ids);
    expect(assistant.workflow_ids).toEqual(investigator.workflow_ids);
    expect(assistant.post_execution_workflow_ids).toEqual(investigator.post_execution_workflow_ids);
    expect(assistant.tools?.[0]?.tool_ids).toContain('proposals.create');
    expect(investigator.tools?.[0]?.tool_ids).not.toContain('proposals.create');
  });

  it('loads the Nightshift team skills, which the investigator does not', async () => {
    const assistant = await configurationFor(getAssistantAgentType(options));
    const investigator = await configurationFor(getInvestigationAgentType(options));

    expect(assistant.skill_ids).toEqual([
      'nightshift-team-automations',
      'nightshift-onboard-team',
      'nightshift-team-detections',
      'nightshift-update-wiki',
      'nightshift-gather-context',
    ]);
    expect(investigator.skill_ids).toEqual([]);
  });

  it('adds the automations tools and a skills pointer, which the investigator does not get', async () => {
    const assistant = await configurationFor(getAssistantAgentType(options));
    const investigator = await configurationFor(getInvestigationAgentType(options));

    expect(assistant.tools?.[0]?.tool_ids).toEqual(
      expect.arrayContaining([
        'platform.nightshift.automations.list',
        'platform.nightshift.automations.propose',
      ])
    );
    expect(investigator.tools?.[0]?.tool_ids).not.toContain(
      'platform.nightshift.automations.propose'
    );
    expect(ASSISTANT_INSTRUCTIONS).toContain('nightshift-team-automations');
    expect(ASSISTANT_INSTRUCTIONS).toContain('nightshift-update-wiki');
  });

  it('inherits the investigator saved connectors, deduplicated', async () => {
    const request = httpServerMock.createKibanaRequest();
    const getInheritedConnectorIds = jest.fn(async () => ['github', 'github', 'pagerduty']);
    const { baseConfiguration } = getAssistantAgentType({ ...options, getInheritedConnectorIds });
    if (typeof baseConfiguration !== 'function') throw new Error('Expected a resolver');

    const { connector_ids: connectorIds } = await baseConfiguration({ request, spaceId: 'ops' });

    expect(connectorIds).toEqual(['github', 'pagerduty']);
    expect(getInheritedConnectorIds).toHaveBeenCalledWith({ request, spaceId: 'ops' });
  });

  it('keeps no connectors when the inherited connectors cannot be read', async () => {
    const logger = loggingSystemMock.createLogger();
    const { baseConfiguration } = getAssistantAgentType({
      ...options,
      getInheritedConnectorIds: async () => {
        throw new Error('registry down');
      },
      logger,
    });
    if (typeof baseConfiguration !== 'function') throw new Error('Expected a resolver');

    const { connector_ids: connectorIds } = await configurationFor({
      ...getAssistantAgentType(options),
      baseConfiguration,
    });

    expect(connectorIds).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to resolve inherited connectors for space "default": registry down'
    );
  });

  it('points to the workspace files instead of embedding their guidance', () => {
    for (const path of [
      '/workspace/connectors.md',
      '/workspace/.connector-docs/elastic.md',
      '/workspace/wiki/INDEX.md',
      '/workspace/memories/.index.json',
    ]) {
      expect(ASSISTANT_INSTRUCTIONS).toContain(path);
    }
    expect(ASSISTANT_INSTRUCTIONS).not.toContain('decision-trees');
  });

  it('appends the space custom context like the investigator', async () => {
    const { baseConfiguration } = getAssistantAgentType({
      ...options,
      getCustomContextInstructions: async () => 'Team context.',
    });
    if (typeof baseConfiguration !== 'function') throw new Error('Expected a resolver');

    const { instructions } = await baseConfiguration({ spaceId: 'default' } as AgentConfigContext);

    expect(instructions).toBe(`${ASSISTANT_INSTRUCTIONS.trimEnd()}\n\nTeam context.\n`);
  });
});
