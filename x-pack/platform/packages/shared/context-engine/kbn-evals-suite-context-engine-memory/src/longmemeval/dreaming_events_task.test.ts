/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { cleanupDreamingEventsExample, dreamingEventsIds } from './dreaming_events_task';
import type { DreamingKbnClient } from './dreaming_events_task';

describe('dreamingEventsIds', () => {
  it('gives each question its own AI index, agent and sessions in a run', () => {
    const first = dreamingEventsIds('run1', 'gpt4_59149c77');
    const second = dreamingEventsIds('run1', '0862e8bf_abs');

    expect(first.aiIndexId).toBe('lme-ev-run1-gpt4-59149c77');
    expect(second.aiIndexId).toBe('lme-ev-run1-0862e8bf-abs');
    expect(first.backingIndex).toBe('ai-index-idx-lme-ev-run1-gpt4-59149c77');
    expect(first.answerAgentId).toBe('lme-answer-run1-gpt4-59149c77');
    expect(first.sessionPrefix).toBe('lme-ev-run1-gpt4-59149c77-s');
    expect(new Set([first.aiIndexId, second.aiIndexId]).size).toBe(2);
  });

  it('keeps two runs of the same question apart', () => {
    expect(dreamingEventsIds('run1', 'q').aiIndexId).not.toBe(
      dreamingEventsIds('run2', 'q').aiIndexId
    );
  });
});

describe('cleanupDreamingEventsExample', () => {
  const ids = dreamingEventsIds('run1', 'q1');
  const log = { warning: jest.fn() } as unknown as ToolingLog;

  it('tries every step even when one fails, and says which failed', async () => {
    const request = jest
      .fn()
      .mockRejectedValueOnce(new Error('agent gone'))
      .mockResolvedValue({ data: {} });
    const esClient = {
      indices: { delete: jest.fn().mockResolvedValue({}) },
      deleteByQuery: jest.fn().mockRejectedValue(new Error('security_exception')),
    } as unknown as Client;
    const kbnClient: DreamingKbnClient = { request };

    await cleanupDreamingEventsExample({ kbnClient, esClient, ids, log });

    expect(request).toHaveBeenCalledTimes(2);
    expect(esClient.indices.delete).toHaveBeenCalledWith(
      { index: ids.backingIndex },
      { ignore: [404] }
    );
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(log.warning).toHaveBeenCalledTimes(2);
  });
});
