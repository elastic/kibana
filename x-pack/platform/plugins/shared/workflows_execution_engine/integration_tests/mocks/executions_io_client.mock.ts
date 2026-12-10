/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';
import type { EsWorkflowStepExecution } from '@kbn/workflows';
import { executionIoId } from '@kbn/workflows/server';
import type { StepExecutionRepositoryMock } from './step_execution_repository.mock';
import type {
  ExecutionsIoClient,
  GetExecutionsIoByIdsOptions,
} from '../../server/repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import type { EsExecutionIo } from '../../server/repositories/data_access_layer/implementations/executions_io/types';
import type {
  BulkItemResponse,
  BulkRequestOptions,
  BulkResponse,
  GetExecutionsByIdsResponse,
} from '../../server/repositories/data_access_layer/types';

const IO_INDEX = 'workflows-executions-io';

/**
 * In-memory executions IO client for integration tests.
 * An existing id is overwritten, matching stream upserts.
 * Stored values are also copied onto the step execution record so existing
 * assertions can keep reading `input` and `output` from there.
 */
export class InMemoryExecutionsIoClient implements ExecutionsIoClient {
  private readonly documents = new Map<string, EsExecutionIo>();

  constructor(private readonly stepExecutions: StepExecutionRepositoryMock) {
    stepExecutions.setIoProjection((step) => this.project(step));
  }

  public clear(): void {
    this.documents.clear();
  }

  public async getByIds(
    ids: string[],
    options?: GetExecutionsIoByIdsOptions
  ): Promise<GetExecutionsByIdsResponse<EsExecutionIo>> {
    if (ids.length === 0) {
      return { items: [], missing: [] };
    }

    const items: GetExecutionsByIdsResponse<EsExecutionIo>['items'] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const document = projectSource(this.documents.get(id), options?.sourceIncludes?.map(String));
      if (document) {
        items.push({ document, index: IO_INDEX, seqNo: 1, primaryTerm: 1 });
      } else {
        missing.push(id);
      }
    }
    return { items, missing };
  }

  public async bulk(request: BulkRequestOptions<EsExecutionIo>): Promise<BulkResponse> {
    if (request.items.length === 0) {
      return { items: [], errors: false };
    }

    const items: BulkItemResponse[] = request.items.map((item) => {
      if (!('document' in item) || !item.document?.id) {
        return {
          id: '',
          index: '',
          error: { type: 'illegal_argument_exception', reason: 'document id required' },
        };
      }
      return this.upsertOne(item.document as EsExecutionIo);
    });
    return { items, errors: items.some((item) => item.error !== undefined) };
  }

  private upsertOne(document: EsExecutionIo): BulkItemResponse {
    const id = document.id || executionIoId(document.type, document.executionId);
    const existed = this.documents.has(id);
    const stored: EsExecutionIo = {
      ...document,
      id,
      '@timestamp': document['@timestamp'] || new Date().toISOString(),
    };
    this.documents.set(id, stored);
    this.projectStep(document.executionId);
    return {
      id,
      index: IO_INDEX,
      seqNo: 1,
      primaryTerm: 1,
      result: existed ? 'updated' : 'created',
    };
  }

  private projectStep(executionId: string): void {
    const step = this.stepExecutions.stepExecutions.get(executionId);
    if (step) {
      this.project(step);
    }
  }

  private project(step: EsWorkflowStepExecution): void {
    const input = this.documents.get(executionIoId('input', step.id));
    const output = this.documents.get(executionIoId('output', step.id));
    if (input && input.value != null) {
      step.input = input.value;
    }
    if (output) {
      step.output = output.value ?? null;
    }
  }
}

/** Keeps only requested `value.*` fields, matching a `_source` include on the data stream. */
function projectSource(
  document: EsExecutionIo | undefined,
  sourceIncludes?: string[]
): EsExecutionIo | undefined {
  if (!document || !sourceIncludes?.length) {
    return document;
  }
  const valueFields = sourceIncludes
    .filter((field) => field.startsWith('value.'))
    .map((field) => field.slice('value.'.length))
    .filter((field) => field.length > 0);
  const { value } = document;
  if (
    valueFields.length === 0 ||
    value == null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return document;
  }
  const record = value as JsonObject;
  const projected: JsonObject = {};
  for (const field of valueFields) {
    if (field in record) {
      projected[field] = record[field];
    }
  }
  return { ...document, value: projected };
}
