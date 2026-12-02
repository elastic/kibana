/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { classifyOnlineEvalsRoundStepDefinition } from './classify_online_evals_round';

jest.mock('@kbn/workflows-extensions/server', () => ({
  createServerStepDefinition: jest.fn((definition) => definition),
}));

describe('classifyOnlineEvalsRoundStepDefinition', () => {
  it.each([
    ['a first round', {}],
    ['a recovery round', { follow_up: 'alert_recovered' }],
  ])('never scores %s: the agent hook scores every completed round', async (_case, extra) => {
    const definition = classifyOnlineEvalsRoundStepDefinition() as never as {
      handler: (context: unknown) => Promise<{ output: Record<string, unknown> }>;
    };

    const { output } = await definition.handler({
      input: {
        investigation_id: 'inv-1',
        investigation_started_at: '2026-10-27T12:00:00.000Z',
        ...extra,
      },
    });

    expect(output).toEqual({ should_score: false, skip_reason: 'no_round' });
  });
});
