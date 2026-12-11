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
      dynamicToolsNotices(calls[1].messages.slice(loadSkillResult + 1).map(messageText).join('\n'))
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
                "Dynamic tool 'get_alert_details' is not available. No dynamic tools are available.",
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
