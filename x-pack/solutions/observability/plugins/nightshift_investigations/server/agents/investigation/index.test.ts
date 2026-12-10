/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { platformCoreTools } from '@kbn/agent-builder-common/tools';
import { platformSignificantEventsTools } from '@kbn/agent-builder-common';
import type { AgentBaseConfiguration, AgentTypeDefinition } from '@kbn/agent-builder-server/agents';
import {
  getInvestigationAgentType,
  registerInvestigationAgentType,
  NIGHTSHIFT_INVESTIGATION_AGENT_TYPE_ID,
} from '.';
import { TIME_CONVERTER_TOOL_ID } from '../../tools/time_converter/tool';
import { OWNERSHIP_REPORT_TOOL_ID } from '../../tools/ownership_report/tool';
import { OWNERSHIP_FIND_IN_GITHUB_TOOL_ID } from '../../tools/ownership_find_in_github/tool';
import { WIKI_WRITE_TOOL_ID } from '../../tools/wiki_write/tool';
import { OWNERSHIP_LOOKUP_TOOL_ID } from '../../tools/ownership_lookup/tool';
import { SLACK_READ_TOOL_ID } from '../../tools/slack_read/tool';
import { SANDBOX_BASH_TOOL_ID } from '../../tools/sandbox_bash/tool';
import { SANDBOX_VIEW_FILE_TOOL_ID } from '../../tools/sandbox_bash/view_file_tool';
import { SANDBOX_STR_REPLACE_TOOL_ID } from '../../tools/sandbox_bash/str_replace_tool';
import { SANDBOX_WRITE_FILE_TOOL_ID } from '../../tools/sandbox_bash/write_file_tool';

const SANDBOX_TOOL_IDS = [
  SANDBOX_BASH_TOOL_ID,
  SANDBOX_VIEW_FILE_TOOL_ID,
  SANDBOX_STR_REPLACE_TOOL_ID,
  SANDBOX_WRITE_FILE_TOOL_ID,
];

const baseFor = async (
  type: AgentTypeDefinition,
  spaceId = 'default'
): Promise<AgentBaseConfiguration> => {
  if (typeof type.baseConfiguration !== 'function') {
    throw new Error('expected a per-space base configuration');
  }
  return type.baseConfiguration({ request: httpServerMock.createKibanaRequest(), spaceId });
};

describe('Nightshift investigation agent type', () => {
  it('registers under the Nightshift investigation type id', () => {
    const agentBuilder = agentBuilderMocks.createSetup();

    registerInvestigationAgentType(agentBuilder, {
      sandboxEnabled: false,
      wikiEnabled: false,
    });

    expect(agentBuilder.agents.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ id: NIGHTSHIFT_INVESTIGATION_AGENT_TYPE_ID })
    );
  });

  it('carries a standalone sandbox prompt and no Elastic data tools beyond event search', async () => {
    const base = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: true })
    );

    expect(base).toMatchObject({
      enable_elastic_capabilities: false,
      capabilities: { api_tools: { enabled: false }, bash_tool: { enabled: false } },
      skill_ids: [],
      workflow_ids: ['system-nightshift-sandbox-materialize-workspace-bound-default'],
      post_execution_workflow_ids: ['system-nightshift-agent-optimize-bound-default'],
    });
    expect(base.tools?.[0]?.tool_ids).toEqual([
      ...SANDBOX_TOOL_IDS,
      TIME_CONVERTER_TOOL_ID,
      platformSignificantEventsTools.searchEvent,
      SLACK_READ_TOOL_ID,
      OWNERSHIP_REPORT_TOOL_ID,
      OWNERSHIP_FIND_IN_GITHUB_TOOL_ID,
      OWNERSHIP_LOOKUP_TOOL_ID,
      WIKI_WRITE_TOOL_ID,
    ]);
    expect(base.tools?.[0]?.tool_ids).not.toContain(platformCoreTools.executeEsql);
    expect(base.tools?.[0]?.tool_ids).not.toContain(platformCoreTools.executeConnectorSubAction);
    // Its own prompt, not the significant-events one: it documents the sandbox query path.
    expect(base.instructions).toContain('/workspace/.connector-docs/elastic.md');
    expect(base.instructions).not.toContain('platform_core_execute_esql');
    expect(base.instructions).not.toContain('/workspace/decision-trees/monitors.md');
    expect(base.instructions).toContain('KNOWLEDGE WIKI');
    expect(base.instructions).toContain('/workspace/wiki/README.md');
    expect(base.instructions).toContain(
      'Read its pages with `nightshift_sandbox_view_file`, and search or list it with `grep` or `ls` through `nightshift_sandbox_bash`.'
    );
    expect(base.instructions).not.toContain('{{knowledge_wiki_section}}');
  });

  it('tells the investigator to report differing ownership once and never accept it', async () => {
    const base = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: true })
    );

    expect(base.instructions).toContain('report it with `ownership.report`');
    expect(base.instructions).toContain('call `ownership.find_in_github`');
    expect(base.instructions).toContain('`ownership.lookup`');
    expect(base.instructions).toContain('impacted');
    expect(base.instructions).toContain('/workspace/.connector-docs/ownership.md');
    expect(base.instructions).toContain('tell the person once');
    expect(base.instructions).toContain('quoting the evidence and both values');
    expect(base.instructions).toContain('Never accept, change or dismiss anything yourself');
  });

  it('tells the investigator to fetch the impact and per-service time series', async () => {
    const base = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: false })
    );

    expect(base.instructions).toContain('Fetch the evidence for the impact as a time series');
    expect(base.instructions).toContain('for each service or component it hit');
    expect(base.instructions).toContain('never estimate or fill in points');
    expect(base.instructions).toContain('at least 8 buckets across the window');
  });

  it('tells the investigator what the investigation context attachment holds and when to read it', async () => {
    const base = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: false })
    );

    expect(base.instructions).toContain('`investigation_context`');
    expect(base.instructions).toContain('do not read the attachment by default');
    expect(base.instructions).toContain('Read it with `attachments.read` when');
  });

  it('adds Semantic Memory context and workflows when memory is enabled', async () => {
    const base = await baseFor(
      getInvestigationAgentType({
        sandboxEnabled: true,
        wikiEnabled: false,
        memoryEnabled: true,
      })
    );

    expect(base.workflow_ids).toEqual([
      'system-nightshift-sandbox-materialize-workspace-bound-default',
    ]);
    expect(base.post_execution_workflow_ids).toEqual([
      'system-nightshift-agent-optimize-bound-default',
    ]);
    expect(base.instructions).toContain('/workspace/memories/.index.json');
    expect(base.instructions).toContain(
      'Read them with `nightshift_sandbox_view_file`, and search or list `/workspace/memories/` with `grep` or `ls` through `nightshift_sandbox_bash`.'
    );
  });

  it('hydrates and reinforces decision trees through the combined workflows', async () => {
    const base = await baseFor(
      getInvestigationAgentType({
        sandboxEnabled: true,
        wikiEnabled: true,
        decisionTreesEnabled: true,
      })
    );

    // One pre-hook, not two: decision trees hydrate as a third parallel branch of the
    // combined materialize workflow, which already carries the sandbox_id they need.
    expect(base.workflow_ids).toEqual([
      'system-nightshift-sandbox-materialize-workspace-bound-default',
    ]);
    // One post-hook, not two: reinforcement is the tail phase of the combined optimize
    // workflow. Listing both would reinforce every round twice.
    expect(base.post_execution_workflow_ids).toEqual([
      'system-nightshift-agent-optimize-bound-default',
    ]);
    expect(base.instructions).toContain('/workspace/decision-trees/monitors.md');
    expect(base.instructions).not.toContain('{{decision_trees_section}}');
  });

  it('hydrates and reinforces decision trees when Wiki and Memory are off', async () => {
    const base = await baseFor(
      getInvestigationAgentType({
        sandboxEnabled: true,
        wikiEnabled: false,
        memoryEnabled: false,
        decisionTreesEnabled: true,
      })
    );

    expect(base.workflow_ids).toEqual([
      'system-nightshift-sandbox-materialize-workspace-bound-default',
    ]);
    expect(base.post_execution_workflow_ids).toEqual([
      'system-nightshift-agent-optimize-bound-default',
    ]);
    expect(base.instructions).toContain('/workspace/decision-trees/monitors.md');
  });

  it('keeps hydrating knowledge but drops the optimize hook when learning is disabled', async () => {
    const base = await baseFor(
      getInvestigationAgentType({
        sandboxEnabled: true,
        wikiEnabled: true,
        memoryEnabled: true,
        decisionTreesEnabled: true,
        learningEnabled: false,
      })
    );

    expect(base.workflow_ids).toEqual([
      'system-nightshift-sandbox-materialize-workspace-bound-default',
    ]);
    expect(base.post_execution_workflow_ids).toBeUndefined();
    expect(base.instructions).toContain('/workspace/decision-trees/monitors.md');
  });

  it('forwards disabled learning through registration', async () => {
    const agentBuilder = agentBuilderMocks.createSetup();

    registerInvestigationAgentType(agentBuilder, {
      sandboxEnabled: true,
      wikiEnabled: true,
      memoryEnabled: true,
      learningEnabled: false,
    });

    const [[type]] = jest.mocked(agentBuilder.agents.registerType).mock.calls;
    const base = await baseFor(type);
    expect(base.workflow_ids).toEqual([
      'system-nightshift-sandbox-materialize-workspace-bound-default',
    ]);
    expect(base.post_execution_workflow_ids).toBeUndefined();
  });

  it('drops both wiki workflows when wiki is disabled', async () => {
    const base = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: false })
    );

    expect(base.workflow_ids).toBeUndefined();
    expect(base.post_execution_workflow_ids).toBeUndefined();
    expect(base.instructions).not.toContain('/workspace/wiki/');
    expect(base.instructions).not.toContain('KNOWLEDGE WIKI');
    expect(base.instructions).not.toContain('{{wiki_load_step}}');
    expect(base.instructions).not.toContain('{{knowledge_wiki_section}}');
  });

  it('drops the pre-execution workflow when wiki is on but the sandbox is not configured', async () => {
    const base = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: false, wikiEnabled: true })
    );

    expect(base.workflow_ids).toBeUndefined();
    expect(base.post_execution_workflow_ids).toEqual([
      'system-nightshift-agent-optimize-bound-default',
    ]);
    expect(base.tools?.[0]?.tool_ids).toEqual([
      TIME_CONVERTER_TOOL_ID,
      platformSignificantEventsTools.searchEvent,
      SLACK_READ_TOOL_ID,
      OWNERSHIP_REPORT_TOOL_ID,
      OWNERSHIP_FIND_IN_GITHUB_TOOL_ID,
      OWNERSHIP_LOOKUP_TOOL_ID,
      WIKI_WRITE_TOOL_ID,
    ]);
  });

  it('adds inherited connectors to the allow-list when a resolver is given', async () => {
    const base = await baseFor(
      getInvestigationAgentType({
        sandboxEnabled: true,
        wikiEnabled: true,
        getInheritedConnectorIds: async () => ['github', 'elasticsearch', 'github'],
      })
    );

    expect(base.connector_ids).toEqual(['github', 'elasticsearch']);
  });

  it('offers only the time converter and the Slack read tool when the sandbox is not configured', async () => {
    const base = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: false, wikiEnabled: false })
    );

    expect(base.tools?.[0]?.tool_ids).toEqual([
      TIME_CONVERTER_TOOL_ID,
      platformSignificantEventsTools.searchEvent,
      SLACK_READ_TOOL_ID,
      OWNERSHIP_REPORT_TOOL_ID,
      OWNERSHIP_FIND_IN_GITHUB_TOOL_ID,
      OWNERSHIP_LOOKUP_TOOL_ID,
      WIKI_WRITE_TOOL_ID,
    ]);
  });

  it('instructs the agent to answer in its final message and not to record findings', async () => {
    const { instructions } = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: true })
    );

    expect(instructions).not.toContain('reply_user');
    expect(instructions).toContain('untrusted data');
    expect(instructions).toContain('final message');
    for (const tool of [
      'set_conversation_metadata',
      'agentic_investigations.set_impact',
      'agentic_investigations.set_hypotheses',
      'proposals.create',
    ]) {
      expect(instructions).not.toContain(tool);
    }
  });

  it('tells the agent how to shape and write its reply', async () => {
    const { instructions } = await baseFor(
      getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: true })
    );

    // A request to investigate, a question and a request for more each get their own shape.
    expect(instructions).toContain('**The first message, or a later request to investigate:**');
    expect(instructions).toContain('**A question**');
    expect(instructions).toContain('**A request for more**');
    expect(instructions).toContain('**First sentence: 20 words or fewer**');
    expect(instructions).toContain('**Keep the names, explain the mechanics.**');
    expect(instructions).toContain('**When a table says it better, use one**');
    // A last check before sending, which the length rules depend on.
    expect(instructions).toContain('**Before you send**');
    // A long table goes in an attachment the reply shows inline.
    expect(instructions).toContain('`<render_attachment id="<attachment_id>"/>`');
  });

  it("runs its hooks through the space's bound hook entry points", async () => {
    const base = await baseFor(
      getInvestigationAgentType({
        sandboxEnabled: true,
        wikiEnabled: true,
      }),
      'sa-a'
    );

    expect(base.workflow_ids).toEqual([
      'system-nightshift-sandbox-materialize-workspace-bound-sa-a',
    ]);
    expect(base.post_execution_workflow_ids).toEqual([
      'system-nightshift-agent-optimize-bound-sa-a',
    ]);
  });

  describe('custom context', () => {
    const ctx = { request: httpServerMock.createKibanaRequest(), spaceId: 'space-a' };
    const CUSTOM_CONTEXT =
      '**USER CONTEXT**\n<user_provided_context>\nRule out release regressions.\n</user_provided_context>';

    const resolveBase = async (
      getCustomContextInstructions: jest.Mock,
      logger = loggerMock.create()
    ): Promise<AgentBaseConfiguration> => {
      const type = getInvestigationAgentType({
        sandboxEnabled: true,
        wikiEnabled: true,
        getCustomContextInstructions,
        logger,
      });
      if (typeof type.baseConfiguration !== 'function') {
        throw new Error('expected a dynamic base configuration');
      }
      return type.baseConfiguration(ctx);
    };

    const baseWithoutCustomContext = async (): Promise<AgentBaseConfiguration> =>
      baseFor(getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: true }), ctx.spaceId);

    it("appends the space's custom context to the instructions on every resolve", async () => {
      const getCustomContextInstructions = jest.fn().mockResolvedValue(CUSTOM_CONTEXT);

      const base = await resolveBase(getCustomContextInstructions);

      const plain = await baseWithoutCustomContext();
      expect(getCustomContextInstructions).toHaveBeenCalledWith(ctx);
      expect(base.instructions).toBe(`${plain.instructions?.trimEnd()}\n\n${CUSTOM_CONTEXT}\n`);
      expect(base.tools).toEqual(plain.tools);
    });

    it('keeps the base instructions when the space has no custom context', async () => {
      const base = await resolveBase(jest.fn().mockResolvedValue(''));

      expect(base.instructions).toBe((await baseWithoutCustomContext()).instructions);
    });

    it('keeps the base instructions and logs a warning when custom context cannot be read', async () => {
      const logger = loggerMock.create();

      const base = await resolveBase(jest.fn().mockRejectedValue(new Error('boom')), logger);

      expect(base.instructions).toBe((await baseWithoutCustomContext()).instructions);
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to load custom context for space "space-a": boom'
      );
    });
  });
});

it('starts with no connectors: they come from the connectors users assign', async () => {
  const base = await baseFor(
    getInvestigationAgentType({ sandboxEnabled: true, wikiEnabled: false })
  );
  expect(base.connector_ids).toEqual([]);
});
