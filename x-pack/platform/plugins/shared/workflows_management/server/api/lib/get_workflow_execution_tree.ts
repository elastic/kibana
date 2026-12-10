/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EsWorkflowExecution,
  ExecutionChainHop,
  WorkflowExecutionTreeDto,
  WorkflowExecutionTreeNode,
} from '@kbn/workflows';
import type {
  GetWorkflowExecutionsByIdsOptions,
  WorkflowExecutionsDataClient,
} from '@kbn/workflows-execution-engine/server';
import { isIndexNotFoundError } from './es_error_helpers';

export const MAX_TREE_NODES = 1000;
// Bounds the parent walk for runs without the indexed chain, independent of `maxWorkflowDepth`.
const MAX_ANCESTOR_WALK = 50;

const RUN_SOURCE_INCLUDES: NonNullable<GetWorkflowExecutionsByIdsOptions['sourceIncludes']> = [
  'id',
  'spaceId',
  'workflowId',
  'workflowDefinition.name',
  'status',
  'managed',
  'startedAt',
  'finishedAt',
  'duration',
  'createdAt',
  'executionChain',
  'context.parentWorkflowExecutionId',
  'context.parentWorkflowInvocation',
  'context.parentStepId',
];

interface ExecutionTreeQueryParams {
  workflowExecutionsDataClient: WorkflowExecutionsDataClient;
  executionId: string;
  spaceId: string;
}

interface GetWorkflowExecutionTreeParams extends ExecutionTreeQueryParams {
  /** Ids of the given runs the user may see. The others become hidden nodes. */
  getVisibleRunIds: (runs: EsWorkflowExecution[]) => Promise<Set<string>>;
}

const readContextString = (run: EsWorkflowExecution, key: string): string | undefined => {
  const value = run.context?.[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

const readInvocation = (run: EsWorkflowExecution): ExecutionChainHop['invocation'] =>
  run.context?.parentWorkflowInvocation === 'async' ? 'async' : 'sync';

const getRunsByIds = async (
  workflowExecutionsDataClient: WorkflowExecutionsDataClient,
  ids: string[]
): Promise<EsWorkflowExecution[]> => {
  if (ids.length === 0) {
    return [];
  }
  const { items } = await workflowExecutionsDataClient.getByIds(ids, {
    sourceIncludes: RUN_SOURCE_INCLUDES,
  });
  return items.map(({ document }) => document);
};

const getRun = async (
  workflowExecutionsDataClient: WorkflowExecutionsDataClient,
  executionId: string
): Promise<EsWorkflowExecution> => {
  const [run] = await getRunsByIds(workflowExecutionsDataClient, [executionId]);
  if (!run) {
    throw new Error(`Workflow execution not found: ${executionId}`);
  }
  return run;
};

/** Runs above `run` in the same space, top-level run first and direct parent last. */
const getAncestorRuns = async (
  workflowExecutionsDataClient: WorkflowExecutionsDataClient,
  run: EsWorkflowExecution
): Promise<EsWorkflowExecution[]> => {
  if (run.executionChain?.length) {
    const ancestors = await getRunsByIds(
      workflowExecutionsDataClient,
      run.executionChain.map(({ executionId }) => executionId)
    );
    const ancestorsById = new Map(ancestors.map((ancestor) => [ancestor.id, ancestor]));
    return run.executionChain.flatMap(({ executionId }) => {
      const ancestor = ancestorsById.get(executionId);
      return ancestor && ancestor.spaceId === run.spaceId ? [ancestor] : [];
    });
  }

  // Runs without the indexed chain only know their direct parent.
  const ancestors: EsWorkflowExecution[] = [];
  let current = run;
  for (let hop = 0; hop < MAX_ANCESTOR_WALK; hop++) {
    const parentId = readContextString(current, 'parentWorkflowExecutionId');
    if (!parentId) {
      break;
    }
    const [parent] = await getRunsByIds(workflowExecutionsDataClient, [parentId]);
    if (!parent || parent.spaceId !== run.spaceId) {
      break;
    }
    ancestors.unshift(parent);
    current = parent;
  }
  return ancestors;
};

const descendantsQuery = (executionId: string, spaceId: string) => ({
  bool: {
    filter: [{ term: { spaceId } }, { term: { 'executionChain.executionId': executionId } }],
  },
});

/** Runs whose indexed `executionChain` contains `executionId`, oldest first. */
const searchDescendants = async (
  workflowExecutionsDataClient: WorkflowExecutionsDataClient,
  executionId: string,
  spaceId: string
): Promise<{ runs: EsWorkflowExecution[]; truncated: boolean }> => {
  try {
    const response = await workflowExecutionsDataClient.search({
      query: descendantsQuery(executionId, spaceId),
      _source: { includes: RUN_SOURCE_INCLUDES },
      sort: [{ createdAt: { order: 'asc' } }],
      size: MAX_TREE_NODES + 1,
      track_total_hits: false,
    });
    const runs = response.hits.hits
      .map((hit) => hit._source)
      .filter((run): run is EsWorkflowExecution => Boolean(run));
    return { runs: runs.slice(0, MAX_TREE_NODES), truncated: runs.length > MAX_TREE_NODES };
  } catch (error) {
    if (isIndexNotFoundError(error)) {
      return { runs: [], truncated: false };
    }
    throw error;
  }
};

const toNode = (
  run: EsWorkflowExecution,
  isRoot: boolean,
  isVisible: boolean
): WorkflowExecutionTreeNode => {
  const parentExecutionId = isRoot
    ? undefined
    : readContextString(run, 'parentWorkflowExecutionId');
  if (!isVisible) {
    return {
      hidden: true,
      executionId: run.id,
      ...(parentExecutionId ? { parentExecutionId } : {}),
    };
  }
  return {
    executionId: run.id,
    workflowId: run.workflowId ?? '',
    workflowName: run.workflowDefinition?.name ?? '',
    status: run.status,
    ...(isRoot
      ? {}
      : {
          parentExecutionId,
          parentStepId: readContextString(run, 'parentStepId'),
          invocation: readInvocation(run),
        }),
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    duration: run.duration,
  };
};

/** Keeps only the nodes connected to the top-level run. */
const keepReachable = (
  rootExecutionId: string,
  nodes: WorkflowExecutionTreeNode[]
): WorkflowExecutionTreeNode[] => {
  const childrenByParent = new Map<string, WorkflowExecutionTreeNode[]>();
  for (const node of nodes) {
    if (node.parentExecutionId) {
      const siblings = childrenByParent.get(node.parentExecutionId) ?? [];
      childrenByParent.set(node.parentExecutionId, [...siblings, node]);
    }
  }
  const reachable = new Set<string>([rootExecutionId]);
  const queue = [rootExecutionId];
  for (let index = 0; index < queue.length; index++) {
    for (const child of childrenByParent.get(queue[index]) ?? []) {
      if (!reachable.has(child.executionId)) {
        reachable.add(child.executionId);
        queue.push(child.executionId);
      }
    }
  }
  return nodes.filter(({ executionId }) => reachable.has(executionId));
};

/**
 * Every run connected to `executionId`, from the top-level run down, without their steps.
 * Runs the user may not see stay in the tree as hidden nodes, so the runs below them stay connected.
 */
export const getWorkflowExecutionTree = async ({
  workflowExecutionsDataClient,
  executionId,
  spaceId,
  getVisibleRunIds,
}: GetWorkflowExecutionTreeParams): Promise<WorkflowExecutionTreeDto> => {
  const run = await getRun(workflowExecutionsDataClient, executionId);
  if (run.spaceId !== spaceId) {
    return { rootExecutionId: executionId, nodes: [], truncated: false };
  }

  const ancestors = await getAncestorRuns(workflowExecutionsDataClient, run);
  const root = ancestors[0] ?? run;
  const descendants = await searchDescendants(workflowExecutionsDataClient, root.id, spaceId);

  const runsById = new Map<string, EsWorkflowExecution>();
  for (const candidate of [root, ...ancestors, run, ...descendants.runs]) {
    runsById.set(candidate.id, candidate);
  }
  // Creation order, so the layout is the same whichever run the tree is opened from.
  const runs = [...runsById.values()].sort(
    (a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id)
  );
  const visibleRunIds = await getVisibleRunIds(runs);
  const nodes = runs.map((candidate) =>
    toNode(candidate, candidate.id === root.id, visibleRunIds.has(candidate.id))
  );

  return {
    rootExecutionId: root.id,
    nodes: keepReachable(root.id, nodes),
    truncated: descendants.truncated,
  };
};

/**
 * Whether the execution has a parent or child executions that the tree can show: it has the
 * indexed `executionChain`, or other runs have it in theirs. Hidden runs count, since the tree
 * shows them as hidden nodes.
 */
export const hasWorkflowExecutionRelatives = async ({
  workflowExecutionsDataClient,
  executionId,
  spaceId,
}: ExecutionTreeQueryParams): Promise<boolean> => {
  const run = await getRun(workflowExecutionsDataClient, executionId);
  if (run.spaceId !== spaceId) {
    return false;
  }
  if (run.executionChain?.length) {
    return true;
  }
  try {
    const { count } = await workflowExecutionsDataClient.count({
      query: descendantsQuery(executionId, spaceId),
      terminate_after: 1,
    });
    return count > 0;
  } catch (error) {
    if (isIndexNotFoundError(error)) {
      return false;
    }
    throw error;
  }
};
