/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamingKbnClient } from './dreaming_events_task';
import { collectDreamingUsage } from './dreaming_usage';

const SUFFIX = 'lme-ev-run1-q1-37a8eec1ce19687d';
const TRANSCRIPT = `system-context-engine-transcript-dreaming-${SUFFIX}`;
const MEMORY = `system-context-engine-dreaming-${SUFFIX}`;

const usage = (inputTokens: number, outputTokens: number, connectorId = 'connector-a') => ({
  stepUsage: [{ connectorId, stepId: 'extract', inputTokens, outputTokens }],
});

interface FakeStack {
  workflowIds?: string[];
  executionsByWorkflow?: Record<string, string[]>;
  childrenByExecution?: Record<string, string[]>;
  bodies?: Record<string, object>;
}

const fakeClient = ({
  workflowIds = [],
  executionsByWorkflow = {},
  childrenByExecution = {},
  bodies = {},
}: FakeStack): jest.Mocked<DreamingKbnClient> => {
  const request = jest.fn(async ({ path }: { path: string }) => {
    if (path.includes('/dreaming')) {
      return { data: { workflow_ids: workflowIds } };
    }
    const listed = /\/workflow\/(.+)\/executions/.exec(path);
    if (listed) {
      return { data: { results: (executionsByWorkflow[listed[1]] ?? []).map((id) => ({ id })) } };
    }
    const children = /\/executions\/([^/?]+)\/children/.exec(path);
    if (children) {
      return {
        data: (childrenByExecution[children[1]] ?? []).map((executionId) => ({ executionId })),
      };
    }
    const id = /\/executions\/([^?/]+)/.exec(path)?.[1] ?? '';
    return { data: bodies[id] ?? {} };
  });
  return { request } as unknown as jest.Mocked<DreamingKbnClient>;
};

describe('collectDreamingUsage', () => {
  it('finds the batch workflows through the executions that started them, with no names listed', async () => {
    const kbnClient = fakeClient({
      workflowIds: [MEMORY, TRANSCRIPT],
      executionsByWorkflow: { [MEMORY]: ['mem-1'], [TRANSCRIPT]: ['parent-1'] },
      childrenByExecution: { 'parent-1': ['batch-1', 'batch-2'] },
      bodies: { 'batch-1': usage(1_000, 100), 'batch-2': usage(500, 50) },
    });

    const result = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(result.perConnector).toEqual({
      'connector-a': { inputTokens: 1_500, outputTokens: 150, cachedTokens: 0 },
    });
    expect(result).toMatchObject({ executions: 4, executionsWithUsage: 2 });
  });

  it('adds up the step usage of each connector separately', async () => {
    const kbnClient = fakeClient({
      workflowIds: [TRANSCRIPT],
      executionsByWorkflow: { [TRANSCRIPT]: ['parent-1'] },
      childrenByExecution: { 'parent-1': ['batch-1'] },
      bodies: {
        'batch-1': {
          stepUsage: [...usage(500, 50).stepUsage, ...usage(20, 2, 'connector-b').stepUsage],
        },
      },
    });

    const { perConnector } = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(perConnector).toEqual({
      'connector-a': { inputTokens: 500, outputTokens: 50, cachedTokens: 0 },
      'connector-b': { inputTokens: 20, outputTokens: 2, cachedTokens: 0 },
    });
  });

  it('follows children several levels down', async () => {
    const kbnClient = fakeClient({
      workflowIds: [TRANSCRIPT],
      executionsByWorkflow: { [TRANSCRIPT]: ['a'] },
      childrenByExecution: { a: ['b'], b: ['c'] },
      bodies: { c: usage(300, 30) },
    });

    const result = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(result.perConnector['connector-a'].inputTokens).toBe(300);
    expect(result.executions).toBe(3);
  });

  it('counts an execution reached twice once, and stops at a cycle', async () => {
    const kbnClient = fakeClient({
      workflowIds: [MEMORY, TRANSCRIPT],
      executionsByWorkflow: { [MEMORY]: ['shared'], [TRANSCRIPT]: ['shared', 'loop-1'] },
      childrenByExecution: { 'loop-1': ['loop-2'], 'loop-2': ['loop-1'] },
      bodies: { shared: usage(1_000, 100), 'loop-2': usage(10, 1) },
    });

    const result = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(result.perConnector['connector-a']).toEqual({
      inputTokens: 1_010,
      outputTokens: 101,
      cachedTokens: 0,
    });
    expect(result.executions).toBe(3);
  });

  it('counts the cached tokens a step reports', async () => {
    const kbnClient = fakeClient({
      workflowIds: [TRANSCRIPT],
      executionsByWorkflow: { [TRANSCRIPT]: ['batch-1'] },
      bodies: {
        'batch-1': {
          stepUsage: [
            { connectorId: 'connector-a', inputTokens: 1_000, outputTokens: 10, cachedTokens: 400 },
          ],
        },
      },
    });

    const { perConnector } = await collectDreamingUsage({ kbnClient, aiIndexId: 'ai-1' });

    expect(perConnector['connector-a'].cachedTokens).toBe(400);
  });

  it('returns nothing for an AI index with no workflows or executions', async () => {
    const result = await collectDreamingUsage({ kbnClient: fakeClient({}), aiIndexId: 'ai-1' });

    expect(result).toEqual({ perConnector: {}, executions: 0, executionsWithUsage: 0 });
  });
});
