/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ToolResultType, isToolCallStep } from '@kbn/agent-builder-common';
import {
  createScenario,
  expectAppendOnly,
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

/** The definitions of a tool in a `dynamic_tools` result, serialized (quotes escaped) in a tool message. */
const definitionCount = (text: string, toolId: string) =>
  text.split(`\\"tool_id\\":\\"${toolId}\\"`).length - 1;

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

    // the definition comes with the load_skill result, not before
    expect(definitionCount(messagesText(calls[0]), 'get_alert_details')).toBe(0);
    expect(definitionCount(messagesText(calls[1]), 'get_alert_details')).toBe(1);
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
    // the skill's tools are stored with the conversation, to be restored on the next turn
    expect(first.conversation.state?.dynamic_tool_ids).toEqual(['get_alert_details']);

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
    // described once, by the first turn's load_skill result
    expect(definitionCount(messagesText(second.calls[0]), 'get_alert_details')).toBe(1);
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
