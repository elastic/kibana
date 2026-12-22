/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ToolResultType, isSkillLoadedEvent, isToolCallStep } from '@kbn/agent-builder-common';
import { MessageRole } from '@kbn/inference-common';
import {
  createScenario,
  dynamicToolDefinitionCount,
  expectAppendOnly,
  messageText,
  messagesText,
  type ScenarioAttachmentType,
  type ScenarioSkill,
  type ScenarioTool,
} from './harness.test_helpers';

/** A registry tool only the skill registers, reached through `execute_dynamic_tool`. */
const getAlertDetails: ScenarioTool = {
  id: 'get_alert_details',
  description: 'Fetches the details of an alert by id.',
  schema: z.object({ alert_id: z.string() }),
  handler: ({ alert_id: alertId }) => ({
    results: [{ type: ToolResultType.other, data: { alert_id: alertId, severity: 'high' } }],
  }),
};

const alertTriage: ScenarioSkill = {
  id: 'alert-triage-skill',
  name: 'alert-triage',
  description: 'Triages alerts.',
  tools: ['get_alert_details'],
};

const loadSkillCall = {
  toolCalls: [{ function: { name: 'load_skill', arguments: { skill: 'alert-triage' } } }],
};

const getAlertDetailsCall = {
  toolCalls: [
    {
      function: {
        name: 'execute_dynamic_tool',
        arguments: { tool_id: 'get_alert_details', params: { alert_id: 'a1' } },
      },
    },
  ],
};

/** The dynamic tools notices of the text: each `<dynamic_tools>` block with the line introducing it. */
const dynamicToolsNotices = (text: string) =>
  text.match(/^.*\n<dynamic_tools>[\s\S]*?<\/dynamic_tools>/gm) ?? [];

describe('a skill loaded during the run', () => {
  it('makes its tools callable through execute_dynamic_tool from the next model call, with the native tool list unchanged', async () => {
    const scenario = createScenario({
      unselectedTools: [getAlertDetails],
      skills: [alertTriage],
    });

    const { round, calls } = await scenario.turn('Triage alert a1', [
      loadSkillCall,
      getAlertDetailsCall,
      'A high severity alert.',
    ]);

    expect(round.response.message).toBe('A high severity alert.');
    const toolCalls = round.steps.filter(isToolCallStep);
    expect(toolCalls.map((step) => step.tool_id)).toEqual(['load_skill', 'get_alert_details']);
    expect(toolCalls[1]).toEqual(
      expect.objectContaining({
        invocation: 'dynamic',
        params: { alert_id: 'a1' },
        results: [expect.objectContaining({ data: { alert_id: 'a1', severity: 'high' } })],
      })
    );

    // the definition comes in a notice after the load_skill result, not before and not inside it
    expect(dynamicToolDefinitionCount(messagesText(calls[0]), 'get_alert_details')).toBe(0);
    expect(dynamicToolDefinitionCount(messagesText(calls[1]), 'get_alert_details')).toBe(1);
    const loadSkillResult = calls[1].messages.findIndex(
      (message) => message.role === MessageRole.Tool
    );
    expect(messageText(calls[1].messages[loadSkillResult])).not.toContain('<dynamic_tools>');
    expect(
      dynamicToolsNotices(
        calls[1].messages
          .slice(loadSkillResult + 1)
          .map(messageText)
          .join('\n')
      )
    ).toEqual([
      `Dynamic tools available in this conversation. Call one through execute_dynamic_tool.
<dynamic_tools>
{"tool_id":"get_alert_details","description":"Fetches the details of an alert by id.","parameters":{"type":"object","properties":{"alert_id":{"type":"string"}},"required":["alert_id"]}}
</dynamic_tools>`,
    ]);
    expect(calls[0].tools).toHaveProperty('load_skill');
    expect(calls[0].tools).not.toHaveProperty('get_alert_details');
    expect(calls.map((call) => call.tools)).toEqual(calls.map(() => calls[0].tools));
    expectAppendOnly(calls);
  });

  it('keeps its tools callable on the next turn without loading the skill again', async () => {
    const scenario = createScenario({
      unselectedTools: [getAlertDetails],
      skills: [alertTriage],
    });
    const first = await scenario.turn('Load the triage skill', [loadSkillCall, 'Loaded.']);
    // the load is stored as an event, not as tool ids: the next turn derives the tools from it
    expect(first.conversation.state ?? {}).not.toHaveProperty('dynamic_tool_ids');
    expect((first.conversation.events ?? []).filter(isSkillLoadedEvent)).toEqual([
      expect.objectContaining({
        data: { skill_id: 'alert-triage-skill', tool_call_id: expect.any(String) },
      }),
    ]);

    const second = await scenario.turn('Triage alert a1', [
      getAlertDetailsCall,
      'A high severity alert.',
    ]);

    expect(second.round.response.message).toBe('A high severity alert.');
    expect(second.round.steps.filter(isToolCallStep)).toEqual([
      expect.objectContaining({
        tool_id: 'get_alert_details',
        invocation: 'dynamic',
        results: [expect.objectContaining({ data: { alert_id: 'a1', severity: 'high' } })],
      }),
    ]);
    // described once, by the notice of the first turn's skill load
    expect(dynamicToolDefinitionCount(messagesText(second.calls[0]), 'get_alert_details')).toBe(1);
    const allCalls = [...first.calls, ...second.calls];
    expect(allCalls.map((call) => call.tools)).toEqual(allCalls.map(() => first.calls[0].tools));
    expectAppendOnly(allCalls);
  });

  it('does not make its tools callable before the skill is loaded', async () => {
    const scenario = createScenario({
      unselectedTools: [getAlertDetails],
      skills: [alertTriage],
    });

    const { round } = await scenario.turn('Triage alert a1', [
      getAlertDetailsCall,
      loadSkillCall,
      getAlertDetailsCall,
      'A high severity alert.',
    ]);

    const [beforeLoad, , afterLoad] = round.steps.filter(isToolCallStep);
    expect(beforeLoad).toEqual(
      expect.objectContaining({
        tool_id: 'get_alert_details',
        invocation: 'dynamic',
        results: [
          expect.objectContaining({
            type: ToolResultType.error,
            data: expect.objectContaining({
              message:
                "Dynamic tool 'get_alert_details' is not available. No dynamic tools are available. If it belongs to a skill, load that skill to make it available.",
            }),
          }),
        ],
      })
    );
    expect(afterLoad).toEqual(
      expect.objectContaining({
        tool_id: 'get_alert_details',
        results: [expect.objectContaining({ data: { alert_id: 'a1', severity: 'high' } })],
      })
    );
  });
});

/** An alert attachment binds its own `get_alert_details`, under the id the triage skill's tool has. */
const alertType: ScenarioAttachmentType = {
  id: 'alert',
  description: 'An alert under investigation.',
  boundedTools: (attachment) => [
    {
      id: 'get_alert_details',
      description: `Fetches the details of alert ${attachment.id}.`,
      schema: z.object({ alert_id: z.string() }),
      handler: ({ alert_id: alertId }) => ({
        results: [
          { type: ToolResultType.other, data: { alert_id: alertId, severity: 'critical' } },
        ],
      }),
    },
  ],
};

const alert = { id: 'alert-a1', type: 'alert', data: { alert_id: 'a1' } };

/** A registry tool only the runbooks skill registers. */
const findRunbook: ScenarioTool = {
  id: 'find_runbook',
  description: 'Finds the runbook of an alert.',
  schema: z.object({ alert_id: z.string() }),
  handler: () => ({ results: [{ type: ToolResultType.other, data: { runbook: 'restart' } }] }),
};

const runbooks: ScenarioSkill = {
  id: 'runbooks-skill',
  name: 'runbooks',
  description: 'Finds runbooks.',
  tools: ['find_runbook'],
};

describe('a skill loaded while an attachment provides a tool under the id of a loaded skill’s tool', () => {
  it('keeps the attachment’s tool the one called', async () => {
    const scenario = createScenario({
      unselectedTools: [getAlertDetails, findRunbook],
      skills: [alertTriage, runbooks],
      attachmentTypes: [alertType],
    });
    const first = await scenario.turn('Triage alert a1', [
      loadSkillCall,
      getAlertDetailsCall,
      'A high severity alert.',
    ]);
    // without the attachment, the id is the skill's tool
    expect(first.round.steps.filter(isToolCallStep)[1].results).toEqual([
      expect.objectContaining({ data: { alert_id: 'a1', severity: 'high' } }),
    ]);

    const second = await scenario.turn(
      { message: 'Here is the alert, find its runbook', attachments: [alert] },
      [
        getAlertDetailsCall,
        { toolCalls: [{ function: { name: 'load_skill', arguments: { skill: 'runbooks' } } }] },
        getAlertDetailsCall,
        'A critical alert.',
      ]
    );

    const [beforeLoad, load, afterLoad] = second.round.steps.filter(isToolCallStep);
    expect(load.tool_id).toBe('load_skill');
    // the attachment's tool wins the id, also once another skill is loaded
    expect(beforeLoad.results).toEqual([
      expect.objectContaining({ data: { alert_id: 'a1', severity: 'critical' } }),
    ]);
    expect(afterLoad.results).toEqual([
      expect.objectContaining({ data: { alert_id: 'a1', severity: 'critical' } }),
    ]);
  });
});

const listDynamicToolsCall = {
  toolCalls: [{ function: { name: 'list_dynamic_tools', arguments: {} } }],
};

const getDynamicToolSchemaCall = (toolId: string) => ({
  toolCalls: [{ function: { name: 'get_dynamic_tool_schema', arguments: { tool_id: toolId } } }],
});

describe('listing the dynamic tools and getting a schema around a skill load', () => {
  it('lists none before the load and the skill’s tools after it, with the native tool list unchanged', async () => {
    const scenario = createScenario({
      unselectedTools: [getAlertDetails],
      skills: [alertTriage],
    });

    const { round, calls } = await scenario.turn('Triage alert a1', [
      listDynamicToolsCall,
      loadSkillCall,
      listDynamicToolsCall,
      getDynamicToolSchemaCall('get_alert_details'),
      'The triage skill is loaded.',
    ]);

    const toolCalls = round.steps.filter(isToolCallStep);
    expect(toolCalls.map((step) => step.tool_id)).toEqual([
      'list_dynamic_tools',
      'load_skill',
      'list_dynamic_tools',
      'get_dynamic_tool_schema',
    ]);
    const [beforeLoad, , afterLoad, schema] = toolCalls;
    expect(beforeLoad.results).toEqual([
      expect.objectContaining({
        type: ToolResultType.other,
        data: {
          tools: [],
          message:
            'No dynamic tools are available. Dynamic tools become available when a skill is loaded or an attachment that provides tools is added.',
        },
      }),
    ]);
    expect(afterLoad.results).toEqual([
      expect.objectContaining({
        type: ToolResultType.other,
        data: {
          tools: [
            { tool_id: 'get_alert_details', description: 'Fetches the details of an alert by id.' },
          ],
        },
      }),
    ]);
    // the same definition the skill load's notice renders
    expect(schema.results).toEqual([
      expect.objectContaining({
        type: ToolResultType.other,
        data: {
          tool_id: 'get_alert_details',
          description: 'Fetches the details of an alert by id.',
          parameters: {
            type: 'object',
            properties: { alert_id: { type: 'string' } },
            required: ['alert_id'],
          },
        },
      }),
    ]);

    expect(calls[0].tools).toHaveProperty('execute_dynamic_tool');
    expect(calls[0].tools).toHaveProperty('list_dynamic_tools');
    expect(calls[0].tools).toHaveProperty('get_dynamic_tool_schema');
    expect(calls.map((call) => call.tools)).toEqual(calls.map(() => calls[0].tools));
    expectAppendOnly(calls);
  });
});
