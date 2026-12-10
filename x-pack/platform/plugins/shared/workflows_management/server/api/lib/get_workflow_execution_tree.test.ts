/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { EsWorkflowExecution } from '@kbn/workflows';
import type { WorkflowExecutionsDataClient } from '@kbn/workflows-execution-engine/server';
import {
  createMockGetExecutionsByIdsResponse,
  createMockWorkflowDataClient,
} from '@kbn/workflows-execution-engine/server/mocks';
import {
  getWorkflowExecutionTree,
  hasWorkflowExecutionRelatives,
  MAX_TREE_NODES,
} from './get_workflow_execution_tree';

const hop = (executionId: string, invocation: 'sync' | 'async' = 'sync') => ({
  executionId,
  workflowId: `${executionId}-wf`,
  invocation,
});

const createRun = (
  id: string,
  overrides: Partial<EsWorkflowExecution> = {}
): Partial<EsWorkflowExecution> => ({
  id,
  spaceId: 'default',
  workflowId: `${id}-wf`,
  workflowDefinition: { name: `${id} workflow` } as EsWorkflowExecution['workflowDefinition'],
  status: 'completed' as EsWorkflowExecution['status'],
  startedAt: '2024-01-01T00:00:00Z',
  duration: 1000,
  context: {},
  ...overrides,
});

const childOf = (
  id: string,
  parentId: string,
  chain: Array<ReturnType<typeof hop>>,
  invocation: 'sync' | 'async' = 'sync'
) =>
  createRun(id, {
    executionChain: chain,
    context: {
      parentWorkflowExecutionId: parentId,
      parentStepId: `run_${id}`,
      parentWorkflowInvocation: invocation,
    },
  });

const indexNotFoundError = () =>
  new errors.ResponseError({
    statusCode: 404,
    body: { error: { type: 'index_not_found_exception' } },
  } as never);

describe('get_workflow_execution_tree', () => {
  let workflowDataClient: jest.Mocked<WorkflowExecutionsDataClient>;

  const givenRuns = (runs: Array<Partial<EsWorkflowExecution>>) => {
    workflowDataClient.getByIds.mockImplementation(async (ids) =>
      createMockGetExecutionsByIdsResponse(
        runs.filter(({ id }) => ids.includes(id ?? '')) as EsWorkflowExecution[]
      )
    );
  };

  const givenIndexedDescendants = (runs: Array<Partial<EsWorkflowExecution>>) => {
    workflowDataClient.search.mockResolvedValue({
      hits: { hits: runs.map((run) => ({ _index: 'executions', _source: run })) },
    } as never);
  };

  const createdAt = (second: number) => `2024-01-01T00:00:0${second}Z`;
  const root = createRun('root', { createdAt: createdAt(0) });
  const child = { ...childOf('child', 'root', [hop('root')]), createdAt: createdAt(1) };
  const sibling = {
    ...childOf('sibling', 'root', [hop('root', 'async')], 'async'),
    createdAt: createdAt(2),
  };
  const grandchild = {
    ...childOf('grandchild', 'child', [hop('root'), hop('child')]),
    createdAt: createdAt(3),
  };

  beforeEach(() => {
    workflowDataClient = createMockWorkflowDataClient();
    givenIndexedDescendants([]);
  });

  describe('getWorkflowExecutionTree', () => {
    const allVisible = async (runs: EsWorkflowExecution[]) => new Set(runs.map(({ id }) => id));

    const getTree = (executionId: string, getVisibleRunIds = allVisible) =>
      getWorkflowExecutionTree({
        workflowExecutionsDataClient: workflowDataClient,
        executionId,
        spaceId: 'default',
        getVisibleRunIds,
      });

    it('should throw when the execution does not exist', async () => {
      givenRuns([]);

      await expect(getTree('missing')).rejects.toThrow('Workflow execution not found: missing');
    });

    it('should return no nodes when the execution belongs to another space', async () => {
      givenRuns([createRun('other', { spaceId: 'other-space' })]);

      const tree = await getTree('other');

      expect(tree).toEqual({ rootExecutionId: 'other', nodes: [], truncated: false });
      expect(workflowDataClient.search).not.toHaveBeenCalled();
    });

    it('should return the whole tree from the top-level run, siblings included, when opened from a grandchild', async () => {
      givenRuns([root, child, sibling, grandchild]);
      givenIndexedDescendants([child, sibling, grandchild]);

      const tree = await getTree('grandchild');

      expect(workflowDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                { term: { spaceId: 'default' } },
                { term: { 'executionChain.executionId': 'root' } },
              ],
            },
          },
        })
      );
      expect(tree.rootExecutionId).toBe('root');
      expect(tree.truncated).toBe(false);
      expect(tree.nodes).toEqual([
        expect.objectContaining({ executionId: 'root', workflowName: 'root workflow' }),
        expect.objectContaining({
          executionId: 'child',
          parentExecutionId: 'root',
          parentStepId: 'run_child',
          invocation: 'sync',
        }),
        expect.objectContaining({
          executionId: 'sibling',
          parentExecutionId: 'root',
          invocation: 'async',
        }),
        expect.objectContaining({ executionId: 'grandchild', parentExecutionId: 'child' }),
      ]);
      expect(tree.nodes[0]).not.toHaveProperty('parentExecutionId');
    });

    it('should return the runs in creation order whichever run the tree is opened from', async () => {
      givenRuns([root, child, sibling, grandchild]);
      givenIndexedDescendants([child, sibling, grandchild]);

      const orders = await Promise.all(
        ['root', 'child', 'sibling', 'grandchild'].map(async (executionId) =>
          (await getTree(executionId)).nodes.map((node) => node.executionId)
        )
      );

      orders.forEach((order) => expect(order).toEqual(['root', 'child', 'sibling', 'grandchild']));
    });

    it('should walk up the parent ids when the execution has no indexed chain', async () => {
      const parent = createRun('parent', {
        createdAt: createdAt(1),
        context: { parentWorkflowExecutionId: 'root', parentWorkflowInvocation: 'sync' },
      });
      const run = createRun('run', {
        createdAt: createdAt(2),
        context: { parentWorkflowExecutionId: 'parent', parentWorkflowInvocation: 'async' },
      });
      givenRuns([root, parent, run]);

      const tree = await getTree('run');

      expect(tree.rootExecutionId).toBe('root');
      expect(tree.nodes.map(({ executionId }) => executionId)).toEqual(['root', 'parent', 'run']);
    });

    it('should keep a hidden run as a hidden node so the runs below it stay connected', async () => {
      givenRuns([root, child, sibling, grandchild]);
      givenIndexedDescendants([child, sibling, grandchild]);

      const tree = await getTree(
        'root',
        async (runs) => new Set(runs.map(({ id }) => id).filter((id) => id !== 'child'))
      );

      expect(tree.nodes).toEqual([
        expect.objectContaining({ executionId: 'root' }),
        { hidden: true, executionId: 'child', parentExecutionId: 'root' },
        expect.objectContaining({ executionId: 'sibling', parentExecutionId: 'root' }),
        expect.objectContaining({ executionId: 'grandchild', parentExecutionId: 'child' }),
      ]);
    });

    it('should keep a hidden top-level run as a hidden node without a parent', async () => {
      givenRuns([root, child]);
      givenIndexedDescendants([child]);

      const tree = await getTree(
        'child',
        async (runs) => new Set(runs.map(({ id }) => id).filter((id) => id !== 'root'))
      );

      expect(tree.rootExecutionId).toBe('root');
      expect(tree.nodes).toEqual([
        { hidden: true, executionId: 'root' },
        expect.objectContaining({ executionId: 'child', parentExecutionId: 'root' }),
      ]);
    });

    it('should drop runs that are not connected to the top-level run', async () => {
      const orphan = childOf('orphan', 'missing-parent', [hop('root'), hop('missing-parent')]);
      givenRuns([root]);
      givenIndexedDescendants([orphan]);

      const tree = await getTree('root');

      expect(tree.nodes.map(({ executionId }) => executionId)).toEqual(['root']);
    });

    it('should flag the tree as truncated when there are more runs than the cap', async () => {
      const children = Array.from({ length: MAX_TREE_NODES + 1 }, (_, index) =>
        childOf(`child-${index}`, 'root', [hop('root')])
      );
      givenRuns([root]);
      givenIndexedDescendants(children);

      const tree = await getTree('root');

      expect(tree.truncated).toBe(true);
      expect(tree.nodes).toHaveLength(MAX_TREE_NODES + 1);
    });
  });

  describe('hasWorkflowExecutionRelatives', () => {
    const check = (executionId: string) =>
      hasWorkflowExecutionRelatives({
        workflowExecutionsDataClient: workflowDataClient,
        executionId,
        spaceId: 'default',
      });

    it('should throw when the execution does not exist', async () => {
      givenRuns([]);

      await expect(check('missing')).rejects.toThrow('Workflow execution not found: missing');
    });

    it('should return true without searching when the execution has the indexed chain', async () => {
      givenRuns([child]);

      await expect(check('child')).resolves.toBe(true);
      expect(workflowDataClient.count).not.toHaveBeenCalled();
    });

    it('should return true when other runs have the execution in their indexed chain', async () => {
      givenRuns([root]);
      workflowDataClient.count.mockResolvedValue({ count: 1 } as never);

      await expect(check('root')).resolves.toBe(true);
      expect(workflowDataClient.count).toHaveBeenCalledWith({
        query: {
          bool: {
            filter: [
              { term: { spaceId: 'default' } },
              { term: { 'executionChain.executionId': 'root' } },
            ],
          },
        },
        terminate_after: 1,
      });
    });

    it('should return false for a top-level run without runs below it', async () => {
      givenRuns([root]);
      workflowDataClient.count.mockResolvedValue({ count: 0 } as never);

      await expect(check('root')).resolves.toBe(false);
    });

    it('should return false for a child run created before the indexed chain', async () => {
      givenRuns([
        createRun('legacy', {
          context: { parentWorkflowExecutionId: 'root', parentWorkflowInvocation: 'sync' },
        }),
      ]);
      workflowDataClient.count.mockResolvedValue({ count: 0 } as never);

      await expect(check('legacy')).resolves.toBe(false);
    });

    it('should return false when the execution belongs to another space', async () => {
      givenRuns([createRun('other', { spaceId: 'other-space', executionChain: [hop('root')] })]);

      await expect(check('other')).resolves.toBe(false);
    });

    it('should return false when the executions index does not exist', async () => {
      givenRuns([root]);
      workflowDataClient.count.mockRejectedValue(indexNotFoundError());

      await expect(check('root')).resolves.toBe(false);
    });
  });
});
