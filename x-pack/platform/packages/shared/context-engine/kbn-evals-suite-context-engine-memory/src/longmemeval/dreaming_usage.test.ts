/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamingKbnClient } from './dreaming_events_task';
import { collectDreamingUsage, managedWorkflowIds } from './dreaming_usage';

describe('managedWorkflowIds', () => {
  it('names the seven managed workflows of an AI index by its id and the hash of the space', () => {
    const ids = managedWorkflowIds('lme-ev-gpt4-59149c77', 'default');

    expect(ids).toHaveLength(7);
    expect(ids).toContain(
      'system-context-engine-transcript-dreaming-batch-lme-ev-gpt4-59149c77-37a8eec1ce19687d'
    );
    expect(ids).toContain('system-context-engine-dreaming-lme-ev-gpt4-59149c77-37a8eec1ce19687d');
  });
});

const usage = (inputTokens: number, outputTokens: number, connectorId = 'connector-a') => ({
  stepUsage: [{ connectorId, stepId: 'extract', inputTokens, outputTokens }],
});

const fakeClient = (
  executionsByWorkflow: Record<string, string[]>,
  bodies: Record<string, object>
): DreamingKbnClient => ({
  request: jest.fn(async ({ path }: { path: string }) => {
    const listed = /\/workflow\/(.+)\/executions/.exec(path);
    if (listed) {
      return { data: { results: (executionsByWorkflow[listed[1]] ?? []).map((id) => ({ id })) } };
    }
    const id = /\/executions\/([^?]+)/.exec(path)?.[1] ?? '';
    return { data: bodies[id] ?? {} };
  }) as DreamingKbnClient['request'],
});

describe('collectDreamingUsage', () => {
  const [parentId, batchId] = managedWorkflowIds('ai-1', 'default').slice(1, 3);

  it('adds up the step usage of every execution by connector', async () => {
    const kbnClient = fakeClient(
      { [parentId]: ['parent-1'], [batchId]: ['batch-1', 'batch-2'] },
      {
        'parent-1': { status: 'completed' },
        'batch-1': usage(1_000, 100),
        'batch-2': {
          stepUsage: [...usage(500, 50).stepUsage, ...usage(20, 2, 'connector-b').stepUsage],
        },
      }
    );

    const result = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(result.perConnector).toEqual({
      'connector-a': { inputTokens: 1_500, outputTokens: 150, cachedTokens: 0 },
      'connector-b': { inputTokens: 20, outputTokens: 2, cachedTokens: 0 },
    });
    expect(result).toMatchObject({ executions: 3, executionsWithUsage: 2 });
  });

  it('counts an execution listed under two workflows once', async () => {
    const kbnClient = fakeClient(
      { [parentId]: ['same'], [batchId]: ['same'] },
      { same: usage(1_000, 100) }
    );

    const result = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(result.perConnector['connector-a'].inputTokens).toBe(1_000);
    expect(result.executions).toBe(1);
  });

  it('counts the cached tokens a step reports', async () => {
    const kbnClient = fakeClient(
      { [batchId]: ['batch-1'] },
      {
        'batch-1': {
          stepUsage: [
            { connectorId: 'connector-a', inputTokens: 1_000, outputTokens: 10, cachedTokens: 400 },
          ],
        },
      }
    );

    const { perConnector } = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(perConnector['connector-a'].cachedTokens).toBe(400);
  });

  it('returns nothing for an AI index with no executions', async () => {
    const result = await collectDreamingUsage({ kbnClient: fakeClient({}, {}), aiIndexId: 'ai-1' });

    expect(result).toEqual({ perConnector: {}, executions: 0, executionsWithUsage: 0 });
  });
});
