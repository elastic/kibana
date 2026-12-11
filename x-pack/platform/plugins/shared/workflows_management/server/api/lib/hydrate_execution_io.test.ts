/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowStepExecution } from '@kbn/workflows';
import type { ExecutionsIoClient } from '@kbn/workflows-execution-engine/server/repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import { hydrateExecutionIo } from './hydrate_execution_io';

type ExecutionsIoReader = Pick<ExecutionsIoClient, 'getByIds'>;

describe('hydrateExecutionIo', () => {
  const step = {
    id: 'step-1',
    inputId: 'input:step-1',
    outputId: 'output:step-1',
  } as EsWorkflowStepExecution;

  it('fetches matching full-document projections in one call', async () => {
    const getByIds = jest.fn(async (ids: string[]) => ({
      items: ids.map((id) => ({
        document: {
          id,
          executionId: 'step-1',
          type: id.startsWith('input:') ? 'input' : 'output',
          value: id.startsWith('input:') ? { message: 'hi' } : { done: true },
          size: 1,
        },
      })),
      missing: [],
    }));
    const executionsIoDataClient = { getByIds } as unknown as ExecutionsIoReader;

    await hydrateExecutionIo({
      executionsIoDataClient,
      stepExecutions: [step],
      includeInput: true,
      includeOutput: true,
    });

    expect(getByIds).toHaveBeenCalledTimes(1);
    expect(getByIds).toHaveBeenCalledWith(['input:step-1', 'output:step-1']);
    expect(step.input).toEqual({ message: 'hi' });
    expect(step.output).toEqual({ done: true });
  });

  it('fetches input and output with their own projections', async () => {
    const getByIds = jest.fn(async (ids: string[]) => ({
      items: ids.map((id) => ({
        document: {
          id,
          executionId: 'step-1',
          type: id.startsWith('input:') ? 'input' : 'output',
          value: id.startsWith('input:') ? { message: 'hi' } : { reasoning: 'why' },
          size: 1,
        },
      })),
      missing: [],
    }));
    const executionsIoDataClient = { getByIds } as unknown as ExecutionsIoReader;

    await hydrateExecutionIo({
      executionsIoDataClient,
      stepExecutions: [step],
      includeInput: true,
      includeOutput: true,
      payloadPaths: ['input.message', 'output.reasoning'],
    });

    expect(getByIds).toHaveBeenCalledTimes(2);
    expect(getByIds).toHaveBeenCalledWith(['input:step-1'], {
      sourceIncludes: ['value.message'],
    });
    expect(getByIds).toHaveBeenCalledWith(['output:step-1'], {
      sourceIncludes: ['value.reasoning'],
    });
    expect(step.input).toEqual({ message: 'hi' });
    expect(step.output).toEqual({ reasoning: 'why' });
  });

  it('loads a bare input fully while projecting the output', async () => {
    const getByIds = jest.fn(async (ids: string[]) => ({
      items: ids.map((id) => ({
        document: {
          id,
          executionId: 'step-1',
          type: id.startsWith('input:') ? 'input' : 'output',
          value: id.startsWith('input:')
            ? { message: 'hi', extra: true }
            : { structured_output: { answer: 1 } },
          size: 1,
        },
      })),
      missing: [],
    }));
    const executionsIoDataClient = { getByIds } as unknown as ExecutionsIoReader;

    await hydrateExecutionIo({
      executionsIoDataClient,
      stepExecutions: [step],
      includeInput: true,
      includeOutput: true,
      payloadPaths: ['input', 'output.structured_output'],
    });

    expect(getByIds).toHaveBeenCalledWith(['input:step-1']);
    expect(getByIds).toHaveBeenCalledWith(['output:step-1'], {
      sourceIncludes: ['value.structured_output'],
    });
    expect(step.input).toEqual({ message: 'hi', extra: true });
    expect(step.output).toEqual({ structured_output: { answer: 1 } });
  });
});
