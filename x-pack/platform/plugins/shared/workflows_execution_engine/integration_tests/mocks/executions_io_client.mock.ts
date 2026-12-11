/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject, JsonValue } from '@kbn/utility-types';
import type { EsWorkflowStepExecution } from '@kbn/workflows';
import type { ExecutionIoType } from '@kbn/workflows/server';
import { executionIoId, parseExecutionIoId } from '@kbn/workflows/server';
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

export interface InMemoryExecutionsIoClientOptions {
  /**
   * Step docs to mirror IO onto for assertion compatibility (nightshift / older suites).
   * Mirroring is skipped when {@link shouldMirrorToStep} returns false.
   */
  stepExecutions?: Map<string, EsWorkflowStepExecution>;
  /** When false, do not project IO values onto step docs (e.g. heap suites). Default true. */
  shouldMirrorToStep?: () => boolean;
}

/**
 * In-memory executions IO client for integration tests.
 * An existing id is overwritten, matching stream upserts.
 * Optionally mirrors values onto step docs so `step.output` / `step.input` still work.
 */
export class InMemoryExecutionsIoClient implements ExecutionsIoClient {
  private readonly documents = new Map<string, EsExecutionIo>();
  private readonly stepExecutions: Map<string, EsWorkflowStepExecution> | undefined;
  private readonly shouldMirrorToStep: () => boolean;

  constructor(options: InMemoryExecutionsIoClientOptions = {}) {
    this.stepExecutions = options.stepExecutions;
    this.shouldMirrorToStep = options.shouldMirrorToStep ?? (() => true);
  }

  public clear(): void {
    this.documents.clear();
  }

  /** Sync read of a stored IO value (assertion helper). */
  public getValue(type: ExecutionIoType, executionId: string): JsonValue | null | undefined {
    return this.documents.get(executionIoId(type, executionId))?.value;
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
    this.mirrorToStep(stored);
    return {
      id,
      index: IO_INDEX,
      seqNo: 1,
      primaryTerm: 1,
      result: existed ? 'updated' : 'created',
    };
  }

  /**
   * Re-apply stored IO onto a step doc. Call after step upserts so payloads
   * still appear when the engine wrote IO before the step document existed.
   */
  public mirrorExistingForStep(executionId: string): void {
    if (!this.stepExecutions || !this.shouldMirrorToStep()) {
      return;
    }
    const step = this.stepExecutions.get(executionId);
    if (!step) {
      return;
    }
    const input = this.documents.get(executionIoId('input', executionId));
    if (input) {
      step.input = input.value;
    }
    const output = this.documents.get(executionIoId('output', executionId));
    if (output) {
      step.output = output.value;
    }
  }

  private mirrorToStep(document: EsExecutionIo): void {
    const parsed = parseExecutionIoId(document.id);
    if (!parsed) {
      return;
    }
    this.mirrorExistingForStep(parsed.executionId);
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
