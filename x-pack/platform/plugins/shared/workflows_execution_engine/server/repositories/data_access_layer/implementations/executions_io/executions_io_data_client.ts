/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowStepExecution } from '@kbn/workflows';
import { parseExecutionIoId } from '@kbn/workflows/server';

import type { EsExecutionIo } from './types';
import type {
  BulkRequestOptions,
  BulkResponse,
  DataClient,
  ExecutionSourceProjectionField,
  GetExecutionsByIdsOptions,
  GetExecutionsByIdsResponse,
  StepExecutionsDataClient,
} from '../../types';

/** Step store that still holds input and output for reads that miss the IO data stream. */
export type StepExecutionIoStore = Pick<StepExecutionsDataClient, 'getByIds'>;

export interface ExecutionsIoDataClientDeps {
  streamClient: Pick<DataClient<EsExecutionIo>, 'getByIds' | 'bulk'>;
  stepExecutionsDataClient: StepExecutionIoStore;
}

/** Optional `_source` filter for {@link ExecutionsIoClient.getByIds}. */
export type GetExecutionsIoByIdsOptions = GetExecutionsByIdsOptions<EsExecutionIo>;

/** Client for execution IO documents. */
export interface ExecutionsIoClient {
  getByIds(
    ids: string[],
    options?: GetExecutionsIoByIdsOptions
  ): Promise<GetExecutionsByIdsResponse<EsExecutionIo>>;
  bulk(request: BulkRequestOptions<EsExecutionIo>): Promise<BulkResponse>;
}

type IoHit = GetExecutionsByIdsResponse<EsExecutionIo>['items'][number];
type StepIoHit = GetExecutionsByIdsResponse<EsWorkflowStepExecution>['items'][number];
type StepSourceIncludes = ExecutionSourceProjectionField<EsWorkflowStepExecution>[];

/**
 * Reads IO from the executions IO data stream via {@link DataStreamDataClient},
 * then from step documents through the step client. Writes go only to the IO
 * data stream via {@link bulk}.
 */
export class ExecutionsIoDataClient implements ExecutionsIoClient {
  private readonly streamClient: Pick<DataClient<EsExecutionIo>, 'getByIds' | 'bulk'>;
  private readonly stepExecutionsDataClient: StepExecutionIoStore;

  constructor(deps: ExecutionsIoDataClientDeps) {
    this.streamClient = deps.streamClient;
    this.stepExecutionsDataClient = deps.stepExecutionsDataClient;
  }

  public async getByIds(
    ids: string[],
    options?: GetExecutionsIoByIdsOptions
  ): Promise<GetExecutionsByIdsResponse<EsExecutionIo>> {
    if (ids.length === 0) {
      return { items: [], missing: [] };
    }

    const response = await this.streamClient.getByIds(ids, options);
    const byId = new Map(
      response.items.map((item) => [item.document.id, normalizeIoHit(item)] as const)
    );
    const missingIds = ids.filter((id) => !byId.has(id));
    if (missingIds.length === 0) {
      return {
        items: ids.flatMap((id) => {
          const item = byId.get(id);
          return item ? [item] : [];
        }),
        missing: [],
      };
    }

    const sourceIncludes = options?.sourceIncludes?.map(String).filter((field) => field.length > 0);
    const fromSteps = await this.readStepExecutions(missingIds, sourceIncludes);
    for (const [id, item] of fromSteps) {
      byId.set(id, item);
    }

    return {
      items: ids.flatMap((id) => {
        const item = byId.get(id);
        return item ? [item] : [];
      }),
      missing: ids.filter((id) => !byId.has(id)),
    };
  }

  public bulk(request: BulkRequestOptions<EsExecutionIo>): Promise<BulkResponse> {
    return this.streamClient.bulk(request);
  }

  /**
   * Reads input and output from step documents through the step client.
   * That client follows the configured step store, including its legacy index.
   * A failed request is thrown. These documents are the only copy of the payload,
   * so a miss here must not look like an absent input or output.
   * Variable documents never lived on step documents.
   */
  private async readStepExecutions(
    ioIds: string[],
    sourceIncludes?: string[]
  ): Promise<Map<string, IoHit>> {
    const byId = new Map<string, IoHit>();
    const parsed: Array<{ id: string; type: 'input' | 'output'; executionId: string }> =
      ioIds.flatMap((id) => {
        const parts = parseExecutionIoId(id);
        if (!parts || (parts.type !== 'input' && parts.type !== 'output')) {
          return [];
        }
        return [{ id, type: parts.type, executionId: parts.executionId }];
      });
    if (parsed.length === 0) {
      return byId;
    }

    const requestedTypes = new Map<string, Set<'input' | 'output'>>();
    for (const entry of parsed) {
      const types = requestedTypes.get(entry.executionId) ?? new Set<'input' | 'output'>();
      types.add(entry.type);
      requestedTypes.set(entry.executionId, types);
    }

    const groups = new Map<string, { executionIds: string[]; includes: StepSourceIncludes }>();
    for (const [executionId, types] of requestedTypes) {
      const includes = stepSourceIncludes(types, sourceIncludes);
      const key = includes.join('\0');
      const group = groups.get(key);
      if (group) {
        group.executionIds.push(executionId);
      } else {
        groups.set(key, { executionIds: [executionId], includes });
      }
    }

    const hitsByExecutionId = new Map<string, StepIoHit>();
    for (const group of groups.values()) {
      const response = await this.stepExecutionsDataClient.getByIds(group.executionIds, {
        sourceIncludes: group.includes,
      });
      for (const item of response.items) {
        hitsByExecutionId.set(item.document.id, item);
      }
    }

    for (const entry of parsed) {
      const hit = hitsByExecutionId.get(entry.executionId);
      const value = hit?.document[entry.type];
      if (hit && value !== undefined) {
        byId.set(entry.id, {
          document: {
            id: entry.id,
            executionId: entry.executionId,
            type: entry.type,
            value,
            '@timestamp': '',
          },
          index: hit.index,
          seqNo: hit.seqNo,
          primaryTerm: hit.primaryTerm,
        });
      }
    }

    return byId;
  }
}

/** Fills id-derived fields when the stream source omitted them. */
function normalizeIoHit(item: IoHit): IoHit {
  const parsed = parseExecutionIoId(item.document.id);
  const type = item.document.type ?? parsed?.type;
  if (!type) {
    return item;
  }
  return {
    ...item,
    document: {
      ...item.document,
      id: item.document.id,
      executionId: item.document.executionId || parsed?.executionId || '',
      type,
      size: item.document.size ?? 0,
      '@timestamp': item.document['@timestamp'] ?? '',
    },
  };
}

/** `value.*` on an IO document is `input` / `output` on the step document. */
function stepSourceIncludes(
  types: Set<'input' | 'output'>,
  sourceIncludes?: string[]
): StepSourceIncludes {
  const valueFields = (sourceIncludes ?? [])
    .filter((field) => field.startsWith('value.'))
    .map((field) => field.slice('value.'.length))
    .filter((field) => field.length > 0);
  const includes: StepSourceIncludes = [];
  if (types.has('input')) {
    includes.push(...projectionFields('input', valueFields));
  }
  if (types.has('output')) {
    includes.push(...projectionFields('output', valueFields));
  }
  return includes;
}

function projectionFields(base: 'input' | 'output', valueFields: string[]): StepSourceIncludes {
  if (valueFields.length === 0) {
    return [base];
  }
  return valueFields.map(
    (field) => `${base}.${field}` as ExecutionSourceProjectionField<EsWorkflowStepExecution>
  );
}
