/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@kbn/react-query';
import type {
  TransformResult,
  WorkflowCallPreview,
  WorkflowExecutionDto,
  WorkflowStepExecutionDto,
  WorkflowYaml,
} from '@kbn/workflows';
import {
  ExecutionStatus,
  getWorkflowCallOwnerId,
  indexLatestStepExecutions,
  isExecuteAsyncStepType,
  isTerminalStatus,
  transformWorkflowToGraph,
  WorkflowExecuteAsyncStepOutputSchema,
} from '@kbn/workflows';
import { useWorkflowsApi } from '@kbn/workflows-ui';
import type { WorkflowApi } from '@kbn/workflows-ui';
import { isRecord } from '@kbn/workflows-yaml';
import {
  WORKFLOW_EXECUTION_STEPS_MAX_PAGE_COUNT,
  WORKFLOW_EXECUTION_STEPS_UI_PAGE_SIZE,
} from '../../../../common';
import { isTemplatedValue } from '../../../../common/lib/workflow_dependents/find_call_sites';
import { CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS } from '../../../hooks/polling_constants';
import { triggerSchemas } from '../../../trigger_schemas';

interface PreviewTarget {
  readonly kind: 'workflow' | 'execution';
  readonly id: string;
}

type PreviewSource =
  | PreviewTarget
  | { readonly kind: 'asyncStep'; readonly id: string; readonly executionId: string };

interface PreviewRequest {
  readonly nodeId: string;
  readonly key: string;
  readonly source: PreviewSource;
  readonly ancestors: readonly string[];
}

interface ResolvedPreview extends WorkflowCallPreview {
  readonly target?: PreviewTarget;
  readonly executionStatus?: ExecutionStatus;
}

interface OpenPreview {
  readonly key: string;
  readonly result: ResolvedPreview;
}

interface PreviewScope {
  readonly ancestors: readonly string[];
  readonly executionId?: string;
  readonly executionStatus?: ExecutionStatus;
  readonly attempts: ReturnType<typeof indexLatestStepExecutions>;
}

const EMPTY_OPEN_CALLS: ReadonlyMap<string, OpenPreview | undefined> = new Map();
const EMPTY_ATTEMPTS = indexLatestStepExecutions([]);
const LOADING: ResolvedPreview = { state: 'loading' };
const UNAVAILABLE: ResolvedPreview = { state: 'unavailable' };
const CYCLE: ResolvedPreview = { state: 'cycle' };
const childExecutionIdSchema = WorkflowExecuteAsyncStepOutputSchema.pick({ executionId: true });

const executionScope = (
  ancestors: readonly string[],
  executionId: string | undefined,
  executionStatus: ExecutionStatus | undefined,
  steps: readonly WorkflowStepExecutionDto[] | undefined
): PreviewScope => ({
  ancestors,
  executionId,
  executionStatus,
  attempts: steps ? indexLatestStepExecutions(steps) : EMPTY_ATTEMPTS,
});

const getExecutionSource = (
  scope: PreviewScope,
  attempt: WorkflowStepExecutionDto | undefined,
  asyncStep: boolean
): PreviewSource | ResolvedPreview => {
  const { executionId, executionStatus } = scope;
  if (!executionId) return UNAVAILABLE;
  if (attempt) {
    if (asyncStep && attempt.status === ExecutionStatus.COMPLETED) {
      return { kind: 'asyncStep', id: attempt.id, executionId };
    }
    const recordedChild = attempt.state?.executionId;
    if (!asyncStep && typeof recordedChild === 'string' && recordedChild) {
      return { kind: 'execution', id: recordedChild };
    }
    if (isTerminalStatus(attempt.status)) return UNAVAILABLE;
  }
  return executionStatus && !isTerminalStatus(executionStatus) ? { state: 'waiting' } : UNAVAILABLE;
};

const loadPreview = async (api: WorkflowApi, target: PreviewTarget): Promise<ResolvedPreview> => {
  if (target.kind === 'workflow') {
    const { definition } = await api.getWorkflow(target.id);
    if (!definition) return UNAVAILABLE;
    return { target, definition, state: definition.steps.length ? 'ready' : 'empty' };
  }

  const execution = await api.getExecution(target.id, { omitStepExecutions: true });
  const definition = execution.workflowDefinition;
  if (!definition) return UNAVAILABLE;
  const size = WORKFLOW_EXECUTION_STEPS_UI_PAGE_SIZE;
  const firstPage = await api.getExecutionSteps(target.id, { page: 1, size });
  const pageCount = Math.min(
    Math.ceil(firstPage.total / size),
    WORKFLOW_EXECUTION_STEPS_MAX_PAGE_COUNT
  );
  const pages = await Promise.all(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) =>
      api.getExecutionSteps(target.id, { page: index + 2, size })
    )
  );
  const stepExecutions = [firstPage, ...pages].flatMap(({ results }) => results);
  const partial = stepExecutions.length < (pages.at(-1)?.total ?? firstPage.total);
  return {
    target,
    definition,
    stepExecutions,
    executionStatus: execution.status,
    state: partial ? 'partial' : definition.steps.length ? 'ready' : 'empty',
  };
};

const WorkflowCallPreviewLoader = ({
  request,
  onResolve,
}: {
  request: PreviewRequest;
  onResolve: (nodeId: string, key: string, result: ResolvedPreview) => void;
}) => {
  const api = useWorkflowsApi();
  const { source, ancestors } = request;
  const asyncStep = source.kind === 'asyncStep' ? source : undefined;
  const asyncTarget = useQuery({
    queryKey: ['workflowCallAsyncTarget', asyncStep?.executionId, asyncStep?.id],
    queryFn: async () => {
      if (!asyncStep) return null;
      const { output } = await api.getStepExecution(asyncStep.executionId, asyncStep.id);
      const parsed = childExecutionIdSchema.safeParse(output);
      return parsed.success ? parsed.data.executionId : null;
    },
    enabled: Boolean(asyncStep),
    staleTime: Infinity,
    retry: false,
  });
  const target: PreviewTarget | undefined =
    source.kind === 'asyncStep'
      ? asyncTarget.data
        ? { kind: 'execution', id: asyncTarget.data }
        : undefined
      : source;
  const isCycle = target !== undefined && ancestors.includes(target.id);
  const preview = useQuery({
    queryKey: ['workflowCallPreview', target?.kind, target?.id],
    queryFn: () => (target ? loadPreview(api, target) : UNAVAILABLE),
    enabled: target !== undefined && !isCycle,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (data) =>
      data?.executionStatus && !isTerminalStatus(data.executionStatus)
        ? CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS
        : false,
  });
  const result = isCycle
    ? CYCLE
    : preview.isError || asyncTarget.isError || asyncTarget.data === null
    ? UNAVAILABLE
    : preview.data ?? LOADING;

  const { nodeId, key } = request;
  useEffect(() => {
    onResolve(nodeId, key, result);
  }, [nodeId, key, onResolve, result]);
  return null;
};

interface UseWorkflowCallPreviewsParams {
  readonly active: boolean;
  readonly workflow: WorkflowYaml | undefined;
  readonly workflowId: string | undefined;
  readonly history: boolean;
  readonly selectedExecutionId: string | null | undefined;
  readonly execution: WorkflowExecutionDto | undefined;
  readonly collapsedSections: ReadonlySet<string>;
}

/** Builds the graph from current previews and mounts requests only for visible, open calls. */
export const useWorkflowCallPreviews = ({
  active,
  workflow,
  workflowId,
  history,
  selectedExecutionId,
  execution,
  collapsedSections,
}: UseWorkflowCallPreviewsParams): {
  transformed: TransformResult;
  toggleWorkflowCall: (nodeId: string) => void;
  previewLoaders: React.ReactNode;
} => {
  const graphKey = JSON.stringify([workflowId, history, history ? selectedExecutionId : null]);
  const [expansions, setExpansions] = useState({ graphKey, calls: EMPTY_OPEN_CALLS });
  const openCalls = expansions.graphKey === graphKey ? expansions.calls : EMPTY_OPEN_CALLS;
  const activeExecution =
    openCalls.size && history && execution?.id === selectedExecutionId ? execution : undefined;

  const { transformed, visibleCalls, requests } = useMemo(() => {
    const nextRequests: PreviewRequest[] = [];
    const visible = new Set<string>();
    const rootTarget = history ? activeExecution?.id : workflowId;
    const rootScope = executionScope(
      rootTarget ? [rootTarget] : [],
      activeExecution?.id,
      activeExecution?.status,
      activeExecution?.stepExecutions
    );
    const childScopes = new Map<string, PreviewScope>();
    const graph = transformWorkflowToGraph(
      workflow,
      (type) => triggerSchemas.getTriggerName(type),
      {
        collapsedSections,
        getWorkflowCallPreview: (nodeId, step) => {
          if (!openCalls.has(nodeId)) return undefined;
          visible.add(nodeId);
          const ownerId = getWorkflowCallOwnerId(nodeId);
          const scope = ownerId ? childScopes.get(ownerId) : rootScope;
          if (!scope) return UNAVAILABLE;

          const localId = ownerId ? nodeId.slice(ownerId.length + 1) : nodeId;
          const workflowReference =
            'with' in step && isRecord(step.with) && 'workflow-id' in step.with
              ? step.with['workflow-id']
              : undefined;
          const source = history
            ? getExecutionSource(
                scope,
                scope.attempts[step.name] ?? scope.attempts[localId],
                isExecuteAsyncStepType(step.type)
              )
            : typeof workflowReference === 'string' && workflowReference.trim()
            ? isTemplatedValue(workflowReference)
              ? ({ state: 'dynamic' } as const)
              : ({ kind: 'workflow', id: workflowReference } as const)
            : UNAVAILABLE;
          if ('state' in source) return source;

          const key = JSON.stringify([scope.ancestors, source]);
          nextRequests.push({ nodeId, key, source, ancestors: scope.ancestors });
          const cached = openCalls.get(nodeId);
          if (cached?.key !== key) return LOADING;
          const { result } = cached;
          if (result.target && result.definition) {
            const { kind, id } = result.target;
            childScopes.set(
              nodeId,
              executionScope(
                [...scope.ancestors, id],
                kind === 'execution' ? id : undefined,
                result.executionStatus,
                result.stepExecutions
              )
            );
          }
          return result;
        },
      }
    );
    return { transformed: graph, visibleCalls: visible, requests: nextRequests };
  }, [workflow, workflowId, history, activeExecution, collapsedSections, openCalls]);

  const toggleWorkflowCall = useCallback(
    (nodeId: string) =>
      setExpansions((current) => {
        const calls = new Map(current.graphKey === graphKey ? current.calls : EMPTY_OPEN_CALLS);
        if (calls.has(nodeId)) {
          for (const id of calls.keys()) {
            if (id === nodeId || id.startsWith(`${nodeId}/`)) calls.delete(id);
          }
        } else {
          calls.set(nodeId, undefined);
        }
        return { graphKey, calls };
      }),
    [graphKey]
  );

  useEffect(() => {
    if (expansions.graphKey !== graphKey) {
      setExpansions({ graphKey, calls: EMPTY_OPEN_CALLS });
      return;
    }
    if (visibleCalls.size === openCalls.size) return;
    setExpansions((current) =>
      current.calls !== openCalls
        ? current
        : { graphKey, calls: new Map([...openCalls].filter(([id]) => visibleCalls.has(id))) }
    );
  }, [expansions.graphKey, graphKey, openCalls, visibleCalls]);

  const onResolve = useCallback(
    (nodeId: string, key: string, result: ResolvedPreview) =>
      setExpansions((current) => {
        if (current.graphKey !== graphKey || !current.calls.has(nodeId)) return current;
        const cached = current.calls.get(nodeId);
        if (cached?.key === key && cached.result === result) return current;
        return { graphKey, calls: new Map(current.calls).set(nodeId, { key, result }) };
      }),
    [graphKey]
  );

  return {
    transformed,
    toggleWorkflowCall,
    previewLoaders:
      active &&
      requests.map((request) => (
        <WorkflowCallPreviewLoader
          key={JSON.stringify([graphKey, request.nodeId, request.key])}
          request={request}
          onResolve={onResolve}
        />
      )),
  };
};
