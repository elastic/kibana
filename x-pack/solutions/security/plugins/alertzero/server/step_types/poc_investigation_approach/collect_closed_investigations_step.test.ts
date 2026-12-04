/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { getPocCollectClosedInvestigationsStepDefinition } from './collect_closed_investigations_step';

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
