/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { CONSTRUCTED_CONFIRMATION, askUser } from './ask_user';
import { getPocAskUserStepDefinition } from './ask_user_step';
import { getPocCollectClosedInvestigationsStepDefinition } from './collect_closed_investigations_step';
import { getPocFollowInvestigationApproachStepDefinition } from './follow_investigation_approach_step';

const RULE = 'rule-signin';
const SIGNIN = {
  '@timestamp': '2026-12-02T10:00:00.000Z',
  'user.name': 'erin',
  'event.action': 'user_login',
  'source.ip': '88.27.14.201',
  'source.geo.city_name': 'Madrid',
  'source.geo.country_name': 'Spain',
  'kibana.alert.rule.name': 'Sign-in from an unusual country',
};

const run = async (
  definition: { handler: (context: StepHandlerContext<unknown, unknown>) => unknown },
  input: Record<string, unknown>,
  hits: Array<{ _id: string; _source: Record<string, unknown> }>
) => {
  const search = jest.fn(async () => ({ hits: { hits } }));
  const result = (await definition.handler({
    input,
    contextManager: {
      getFakeRequest: () => ({}),
      getScopedEsClient: () => ({ search }),
      getContext: () => ({ workflow: { spaceId: 'default' } }),
    },
  } as unknown as StepHandlerContext<unknown, unknown>)) as { output?: Record<string, unknown> };
  if (!result.output) throw new Error('The step returned no output');
  return { output: result.output, search };
};

describe('askUser', () => {
  it('asks the alert user about the sign-in and records the reply as constructed', () => {
    expect(askUser('alert-1', SIGNIN)).toEqual({
      asked: {
        alert_id: 'alert-1',
        user_name: 'erin',
        question:
          'Hi erin, we saw a sign-in from Madrid, Spain (88.27.14.201) at 2026-12-02T10:00:00.000Z. Was this you?',
        reply: CONSTRUCTED_CONFIRMATION,
        reply_is_constructed: true,
      },
    });
  });

  it('reads nested alert documents too', () => {
    const result = askUser('alert-1', { user: { name: 'erin' } });
    expect('asked' in result && result.asked.user_name).toBe('erin');
  });

  it('asks nobody when the alert names no user', () => {
    expect(askUser('alert-1', { 'source.ip': '1.2.3.4' })).toEqual({
      reason: 'the alert names no user',
    });
  });
});

describe('POC ask user step', () => {
  it('reports the alerts it could not read', async () => {
    const { output } = await run(
      getPocAskUserStepDefinition(),
      { alert_ids: ['alert-1', 'missing'] },
      [{ _id: 'alert-1', _source: SIGNIN }]
    );

    expect(output.asked).toEqual([expect.objectContaining({ alert_id: 'alert-1' })]);
    expect(output.not_asked).toEqual([{ alert_id: 'missing', reason: 'alert not found' }]);
  });
});

describe('POC follow investigation approach step', () => {
  const setup = (attributes: Record<string, unknown> | undefined) => {
    const recall = jest.fn(async () => ({
      results: [
        { id: 'runbook-1', source: 'ai_index:approaches', content: 'Unrelated.' },
        {
          id: `approach-${RULE}`,
          source: 'ai_index:approaches',
          content: 'Ask the user whether the sign-in was theirs.',
          ...(attributes ? { attributes } : {}),
        },
      ],
      took_ms: 1,
    }));
    const contextEngine = {
      getRecallClient: () => ({ recall }),
    } as unknown as ContextEnginePluginStart;
    return getPocFollowInvestigationApproachStepDefinition({
      getContextEngine: () => contextEngine,
    });
  };
  const input = {
    rule_id: RULE,
    rule_name: 'Sign-in from an unusual country',
    alert_ids: ['alert-1'],
    ai_index_ids: ['approaches'],
  };

  it('asks the user first when the approach learned for this rule says to', async () => {
    const { output } = await run(
      setup({ rule_id: RULE, first_step: 'ask_user', learned_from_count: 4 }),
      input,
      [{ _id: 'alert-1', _source: SIGNIN }]
    );

    expect(output.approach).toEqual(expect.objectContaining({ id: `approach-${RULE}` }));
    expect(output.asked_alert_ids).toEqual(['alert-1']);
    expect(output.context_text).toContain(`[approach-${RULE}]`);
    expect(output.context_text).toContain('learned from 4 closed investigations');
    expect(output.context_text).toContain(`Reply from erin: "${CONSTRUCTED_CONFIRMATION}"`);
  });

  it('does nothing when no approach was learned for this rule', async () => {
    const { output, search } = await run(
      setup({ rule_id: 'another-rule', first_step: 'ask_user' }),
      input,
      []
    );

    expect(output).toEqual({ approach: null, asked: [], asked_alert_ids: [], context_text: '' });
    expect(search).not.toHaveBeenCalled();
  });

  it('passes on an approach that does not start by asking, without asking anyone', async () => {
    const { output, search } = await run(setup({ rule_id: RULE, first_step: 'none' }), input, []);

    expect(output.asked).toEqual([]);
    expect(output.context_text).toContain(`[approach-${RULE}]`);
    expect(search).not.toHaveBeenCalled();
  });
});

describe('POC collect closed investigations step', () => {
  it('turns closed alerts that asked the user into investigations, each with a reference', async () => {
    const { output, search } = await run(
      getPocCollectClosedInvestigationsStepDefinition(),
      { rule_id: RULE },
      [
        {
          _id: 'alert-1',
          _source: {
            ...SIGNIN,
            'kibana.alert.workflow_reason': 'false_positive',
            'kibana.alert.workflow_tags': [
              'az:true_positive',
              'az:poc_asked_user',
              'az:poc_user_confirmed',
            ],
          },
        },
      ]
    );

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: [
              { term: { 'kibana.alert.rule.uuid': RULE } },
              { term: { 'kibana.alert.workflow_status': 'closed' } },
              { term: { 'kibana.alert.workflow_tags': 'az:poc_asked_user' } },
            ],
          },
        },
      })
    );
    expect(output.count).toBe(1);
    expect(output.rule_name).toBe('Sign-in from an unusual country');
    expect(output.text).toContain('Alert Triage verdict before any step: true_positive');
    expect(output.text).toContain('(reply constructed for the demo)');
    expect(output.text).toContain('Outcome: closed as false_positive');
    expect(output.references).toEqual([
      expect.objectContaining({ uri: 'alert://alert-1', relation: 'derived_from' }),
    ]);
  });
});
