/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowStepExecution } from '@kbn/workflows';
import type { ExecutionsIoClient } from '@kbn/workflows-execution-engine/server/repositories/data_access_layer/implementations/executions_io/executions_io_data_client';

export interface HydrateExecutionIoParams {
  executionsIoDataClient: ExecutionsIoClient;
  stepExecutions?: EsWorkflowStepExecution[];
  includeInput?: boolean;
  includeOutput?: boolean;
  /** Step payload paths such as `input.message` or bare `output`. Split per side for IO fetches. */
  payloadPaths?: readonly string[];
}

/**
 * Fills requested step input and output values from the executions IO data client.
 * Ids come from the step documents. Missing IO leaves the payload unset.
 * Matching projections share one `getByIds`; differing projections are fetched separately
 * so one side's fields do not leak onto the other.
 */
export async function hydrateExecutionIo({
  executionsIoDataClient,
  stepExecutions = [],
  includeInput = false,
  includeOutput = false,
  payloadPaths = [],
}: HydrateExecutionIoParams): Promise<void> {
  const inputIds: string[] = [];
  const outputIds: string[] = [];
  for (const step of stepExecutions) {
    if (includeInput && step.inputId) {
      inputIds.push(step.inputId);
    }
    if (includeOutput && step.outputId) {
      outputIds.push(step.outputId);
    }
  }
  if (inputIds.length === 0 && outputIds.length === 0) {
    return;
  }

  const inputIncludes = sideSourceIncludes(payloadPaths, 'input');
  const outputIncludes = sideSourceIncludes(payloadPaths, 'output');
  const items = sameSourceIncludes(inputIncludes, outputIncludes)
    ? await fetchSide(executionsIoDataClient, [...inputIds, ...outputIds], inputIncludes)
    : (
        await Promise.all([
          fetchSide(executionsIoDataClient, inputIds, inputIncludes),
          fetchSide(executionsIoDataClient, outputIds, outputIncludes),
        ])
      ).flat();

  const values = new Map(items.map((item) => [item.document.id, item.document.value]));

  for (const step of stepExecutions) {
    if (includeInput && step.inputId && values.has(step.inputId)) {
      step.input = values.get(step.inputId);
    }
    if (includeOutput && step.outputId && values.has(step.outputId)) {
      step.output = values.get(step.outputId);
    }
  }
}

type IoSourceField = NonNullable<
  NonNullable<Parameters<ExecutionsIoClient['getByIds']>[1]>['sourceIncludes']
>[number];

/** `undefined` means load the whole document for that side. */
function sideSourceIncludes(
  paths: readonly string[],
  side: 'input' | 'output'
): IoSourceField[] | undefined {
  if (paths.includes(side)) {
    return undefined;
  }
  const prefix = `${side}.`;
  const fields = paths
    .filter((path) => path.startsWith(prefix))
    .map((path): IoSourceField => `value.${path.slice(prefix.length)}`);
  return fields.length > 0 ? fields : undefined;
}

function sameSourceIncludes(left: string[] | undefined, right: string[] | undefined): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right || left.length !== right.length) {
    return false;
  }
  return left.every((field, index) => field === right[index]);
}

async function fetchSide(
  executionsIoDataClient: ExecutionsIoClient,
  ids: string[],
  sourceIncludes: IoSourceField[] | undefined
): Promise<Awaited<ReturnType<ExecutionsIoClient['getByIds']>>['items']> {
  if (ids.length === 0) {
    return [];
  }
  const response = sourceIncludes?.length
    ? await executionsIoDataClient.getByIds(ids, { sourceIncludes })
    : await executionsIoDataClient.getByIds(ids);
  return response.items;
}
