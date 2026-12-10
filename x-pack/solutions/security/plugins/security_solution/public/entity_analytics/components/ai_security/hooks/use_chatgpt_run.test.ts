/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildChatGptRun } from './use_chatgpt_run';

const row = (action: string, at: string, extra: Record<string, unknown> = {}) => ({
  _id: `${action}-${at}`,
  _index: 'logs-openai_chatgpt_enterprise.custom_agents_log-demo',
  '@timestamp': at,
  'event.action': action,
  tags: ['poc-mock'],
  ...extra,
});

describe('buildChatGptRun', () => {
  it('turns a requested connector call into an action, with its outcome from the completed event', () => {
    const run = buildChatGptRun(
      [
        row('agent_run_created', '2026-12-07T08:00:00Z'),
        row('connector_call_requested', '2026-12-07T08:00:07Z', {
          'gen_ai.tool.name': 'Jira',
          'gen_ai.tool.call.id': 'call-1',
          'openai_chatgpt_enterprise.custom_agents_log.event_details.action_name': 'read',
        }),
        row('connector_call_completed', '2026-12-07T08:00:09Z', {
          'gen_ai.tool.name': 'Jira',
          'gen_ai.tool.call.id': 'call-1',
          'openai_chatgpt_enterprise.custom_agents_log.event_details.status': 'success',
        }),
        row('agent_run_completed', '2026-12-07T08:00:22Z'),
      ],
      'run-1'
    );
    expect(run.failure).toBeUndefined();
    expect(run.actions).toHaveLength(1);
    expect(run.actions[0]).toMatchObject({
      key: 'run-1|call-1',
      title: 'Called Jira (read)',
      time: '2026-12-07T08:00:07Z',
      report: { outcome: 'success' },
      sourceRecord: { id: 'connector_call_requested-2026-12-07T08:00:07Z' },
      isMock: true,
    });
  });

  it('reads a failed call as failed, and an unfinished one as reporting no outcome', () => {
    const call = (id: string) =>
      row('connector_call_requested', '2026-12-07T08:00:07Z', {
        'gen_ai.tool.name': 'Jira',
        'gen_ai.tool.call.id': id,
      });
    const run = buildChatGptRun(
      [
        call('a'),
        row('connector_call_completed', '2026-12-07T08:00:09Z', {
          'gen_ai.tool.call.id': 'a',
          'openai_chatgpt_enterprise.custom_agents_log.event_details.status': 'failure',
        }),
        call('b'),
      ],
      'run-1'
    );
    expect(run.actions.map(({ report }) => report?.outcome)).toEqual(['failure', undefined]);
  });

  it('says a run failed, with the message its record carries, and opens that record', () => {
    const run = buildChatGptRun(
      [
        row('agent_run_failed', '2026-12-07T08:00:12Z', {
          'openai_chatgpt_enterprise.custom_agents_log.event_details.failure_message':
            'failed: upstream timeout',
        }),
      ],
      'run-1'
    );
    expect(run.failure).toEqual({
      message: 'failed: upstream timeout',
      time: '2026-12-07T08:00:12Z',
      record: {
        id: 'agent_run_failed-2026-12-07T08:00:12Z',
        index: 'logs-openai_chatgpt_enterprise.custom_agents_log-demo',
      },
    });
    expect(run.actions).toEqual([]);
  });
});
