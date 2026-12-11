/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { EsWorkflowStepExecution } from '@kbn/workflows';
import { executionIoId, type ExecutionIoType, parseExecutionIoId } from '@kbn/workflows/server';

import { WORKFLOWS_EXECUTIONS_IO_DATA_STREAM } from './constants';
import type { EsExecutionIo } from './types';
import type {
  BulkItemResponse,
  BulkItemResult,
  BulkResponse,
  ExecutionSourceProjectionField,
  GetExecutionsByIdsResponse,
  StepExecutionsDataClient,
} from '../../types';
import type { DataStreamMetadataManager } from '../data_stream/data_stream_metadata_manager';

/**
 * IO value submitted for create.
 * {@link ExecutionsIoDataClient.bulkCreate} assigns the document id and stamps `@timestamp` when it is omitted.
 */
export type ExecutionIoCreateDocument = Omit<EsExecutionIo, 'id' | '@timestamp'> & {
  '@timestamp'?: string;
};

export interface ExecutionsIoBulkCreateRequest {
  refresh?: boolean | 'wait_for';
  documents: ExecutionIoCreateDocument[];
}

type IdentifiedExecutionIoDocument = ExecutionIoCreateDocument & { id: string };

/** Step store that holds input and output, and accepts the temporary upsert. */
export type StepExecutionIoStore = Pick<StepExecutionsDataClient, 'bulk' | 'getByIds'>;

export interface ExecutionsIoDataClientDeps {
  esClient: ElasticsearchClient;
  metadataManager: DataStreamMetadataManager;
  logger: Logger;
  stepExecutionsDataClient: StepExecutionIoStore;
}

/** Optional `_source` filter for {@link ExecutionsIoClient.getByIds}. */
export interface GetExecutionsIoByIdsOptions {
  sourceIncludes?: string[];
}

/** Client for execution IO documents. */
export interface ExecutionsIoClient {
  getByIds(
    ids: string[],
    options?: GetExecutionsIoByIdsOptions
  ): Promise<GetExecutionsByIdsResponse<EsExecutionIo>>;
  bulkCreate(request: ExecutionsIoBulkCreateRequest): Promise<BulkResponse>;
}

type IoHit = GetExecutionsByIdsResponse<EsExecutionIo>['items'][number];
type StepIoHit = GetExecutionsByIdsResponse<EsWorkflowStepExecution>['items'][number];
type StepSourceIncludes = ExecutionSourceProjectionField<EsWorkflowStepExecution>[];

/**
 * False while a rolling upgrade still reads input and output from the step document.
 * `bulkCreate` follows this flag: the step document, or the executions IO data stream.
 */
export let WRITE_IO_TO_STREAM = false;

/** Flips {@link WRITE_IO_TO_STREAM} from tests. The binding is local to this module. */
export const setWriteIoToStream = (enabled: boolean): void => {
  WRITE_IO_TO_STREAM = enabled;
};

/**
 * Reads step input and output from the executions IO data stream, then from step
 * documents through the step client. `bulkCreate` writes where {@link WRITE_IO_TO_STREAM} says.
 */
export class ExecutionsIoDataClient implements ExecutionsIoClient {
  constructor(private readonly deps: ExecutionsIoDataClientDeps) {}

  public async getByIds(
    ids: string[],
    options?: GetExecutionsIoByIdsOptions
  ): Promise<GetExecutionsByIdsResponse<EsExecutionIo>> {
    if (ids.length === 0) {
      return { items: [], missing: [] };
    }

    const sourceIncludes = options?.sourceIncludes?.filter((field) => field.length > 0);
    // While payloads are written on the step documents, the IO stream has nothing to find.
    const byId = WRITE_IO_TO_STREAM
      ? await this.readRecentBackingIndexes(ids, sourceIncludes)
      : new Map<string, IoHit>();
    const missingIds = ids.filter((id) => !byId.has(id));
    if (missingIds.length > 0) {
      const fromSteps = await this.readStepExecutions(missingIds, sourceIncludes);
      for (const [id, item] of fromSteps) {
        byId.set(id, item);
      }
    }

    return {
      items: ids.flatMap((id) => {
        const item = byId.get(id);
        return item ? [item] : [];
      }),
      missing: ids.filter((id) => !byId.has(id)),
    };
  }

  /**
   * Writes input and output where {@link WRITE_IO_TO_STREAM} says.
   * Per-item errors stay on the response.
   */
  public async bulkCreate(request: ExecutionsIoBulkCreateRequest): Promise<BulkResponse> {
    if (request.documents.length === 0) {
      return { items: [], errors: false };
    }

    const timestamp = new Date().toISOString();
    const documents = request.documents.map((document) => ({
      ...document,
      id: executionIoId(document.type, document.executionId),
      '@timestamp': document['@timestamp'] || timestamp,
    }));
    const writtenById = new Map<string, BulkItemResponse>();

    if (WRITE_IO_TO_STREAM) {
      const response = await this.deps.esClient.bulk<EsExecutionIo>({
        refresh: request.refresh,
        operations: documents.flatMap((document) => [
          {
            create: {
              _index: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
              _id: document.id,
            },
          },
          document,
        ]),
      });

      documents.forEach((document, index) => {
        writtenById.set(document.id, toBulkItemResponse(document.id, response.items[index]));
      });

      // Step inputs are still rewritten after the first write. Overwrite the
      // existing IO document until those writes move to step state.
      // https://github.com/elastic/security-team/issues/20687
      await this.updateConflictingDocs(documents, writtenById, request.refresh);
    } else {
      await this.writePayloadsOnStepExecutions(documents, writtenById, request.refresh);
    }

    const items = documents.map(
      (document): BulkItemResponse =>
        writtenById.get(document.id) ?? {
          id: document.id,
          index: '',
          error: { type: 'unknown_error', reason: 'Missing bulk response item' },
        }
    );
    return { items, errors: items.some((item) => item.error !== undefined) };
  }

  /**
   * One write per step so a conflict retry cannot drop the other side, and a
   * script replaces the payload instead of merging a partial object.
   */
  private async writePayloadsOnStepExecutions(
    documents: IdentifiedExecutionIoDocument[],
    writtenById: Map<string, BulkItemResponse>,
    refresh: ExecutionsIoBulkCreateRequest['refresh']
  ): Promise<void> {
    const groups = coalesceStepPayloads(documents);
    const located = await this.deps.stepExecutionsDataClient.getByIds([...groups.keys()], {
      sourceIncludes: ['id'],
    });
    const indexByExecutionId = new Map(
      located.items.flatMap((item) => (item.index ? [[item.document.id, item.index] as const] : []))
    );
    const present = [...groups.values()].filter((group) =>
      indexByExecutionId.has(group.executionId)
    );
    const missing = [...groups.values()].filter(
      (group) => !indexByExecutionId.has(group.executionId)
    );

    if (present.length > 0) {
      const response = await this.deps.esClient.bulk({
        refresh,
        operations: present.flatMap((group) => {
          const index = indexByExecutionId.get(group.executionId);
          if (index === undefined) {
            return [];
          }
          const params: { input?: EsExecutionIo['value']; output?: EsExecutionIo['value'] } = {};
          if (group.hasInput) params.input = group.input;
          if (group.hasOutput) params.output = group.output;
          return [
            {
              update: {
                _index: index,
                _id: group.executionId,
                retry_on_conflict: 3,
              },
            },
            {
              script: {
                source:
                  "if (params.containsKey('input')) { ctx._source.input = params.input; } if (params.containsKey('output')) { ctx._source.output = params.output; }",
                params,
              },
            },
          ];
        }),
      });
      present.forEach((group, index) => {
        const item = toBulkItemResponse(group.executionId, response.items[index]);
        for (const ioId of group.ioIds) {
          writtenById.set(ioId, { ...item, id: ioId });
        }
      });
    }

    if (missing.length > 0) {
      const stepResponse = await this.deps.stepExecutionsDataClient.bulk({
        refresh,
        items: missing.map((group) => ({
          operation: 'upsert' as const,
          document: {
            id: group.executionId,
            ...(group.hasInput ? { input: group.input } : {}),
            ...(group.hasOutput ? { output: group.output } : {}),
          },
        })),
      });
      missing.forEach((group, index) => {
        const item = stepResponse.items[index];
        if (!item) {
          return;
        }
        for (const ioId of group.ioIds) {
          writtenById.set(ioId, { ...item, id: ioId });
        }
      });
    }
  }

  private async updateConflictingDocs(
    documents: IdentifiedExecutionIoDocument[],
    writtenById: Map<string, BulkItemResponse>,
    refresh: ExecutionsIoBulkCreateRequest['refresh']
  ): Promise<void> {
    const conflicts = documents.filter(
      (document) =>
        writtenById.get(document.id)?.error?.type === 'version_conflict_engine_exception'
    );
    if (conflicts.length === 0) {
      return;
    }

    // A data stream only rejects the create when the id is already in the write
    // index, and that bulk item names the index. getByIds can miss it.
    const located = new Map(
      conflicts.flatMap((document) => {
        const index = writtenById.get(document.id)?.index;
        return index ? [[document.id, index] as const] : [];
      })
    );
    const updated = await this.updateDocuments(conflicts, located, refresh);
    conflicts.forEach((document, index) => {
      const item = updated[index];
      if (item) {
        writtenById.set(document.id, item);
      }
    });
  }

  private async updateDocuments(
    documents: IdentifiedExecutionIoDocument[],
    indexById: ReadonlyMap<string, string>,
    refresh: ExecutionsIoBulkCreateRequest['refresh']
  ): Promise<BulkItemResponse[]> {
    const items = new Array<BulkItemResponse>(documents.length);
    const targets: Array<{
      position: number;
      document: IdentifiedExecutionIoDocument;
      index: string;
    }> = [];
    documents.forEach((document, position) => {
      const index = indexById.get(document.id);
      if (!index) {
        items[position] = {
          id: document.id,
          index: '',
          error: { type: 'document_missing_exception', reason: 'document not found' },
        };
        return;
      }
      targets.push({ position, document, index });
    });

    if (targets.length === 0) {
      return items;
    }

    const response = await this.deps.esClient.bulk<
      EsExecutionIo,
      { value?: EsExecutionIo['value']; size?: number }
    >({
      refresh,
      operations: targets.flatMap(({ document, index }) => [
        {
          update: {
            _index: index,
            _id: document.id,
            retry_on_conflict: 3,
          },
        },
        // Assignment replaces `value`. A partial `doc` update would merge it and
        // leave removed fields, such as a HITL token hash, in the stored payload.
        {
          script: {
            source: 'ctx._source.value = params.value; ctx._source.size = params.size;',
            params: { value: document.value, size: document.size },
          },
        },
      ]),
    });

    targets.forEach(({ position, document }, index) => {
      items[position] = toBulkItemResponse(document.id, response.items[index]);
    });
    return items;
  }

  /** mget the two newest IO backing indexes, then search the data stream for the rest. */
  private async readRecentBackingIndexes(
    ids: string[],
    sourceIncludes?: string[]
  ): Promise<Map<string, IoHit>> {
    const recentIndexes = [...this.deps.metadataManager.getMeta().backingIndexes]
      .slice(-2)
      .reverse();
    const byId = new Map<string, IoHit>();
    if (recentIndexes.length === 0) {
      return byId;
    }

    const lookups = ids.flatMap((id) => recentIndexes.map((index) => ({ id, index })));
    const sourceFilter = sourceFilterFor(sourceIncludes);
    const response = await this.deps.esClient.mget<EsExecutionIo>({
      docs: lookups.map(({ id, index }) => ({
        _index: index,
        _id: id,
        ...(sourceFilter ? { _source: sourceFilter } : {}),
      })),
    });

    response.docs.forEach((doc, index) => {
      const requestedId = lookups[index]?.id;
      if (!requestedId || byId.has(requestedId) || !isFoundMgetDoc(doc)) {
        return;
      }
      const parsed = parseExecutionIoId(requestedId);
      const type = doc._source.type ?? parsed?.type;
      if (!type) {
        return;
      }
      byId.set(requestedId, {
        document: {
          id: requestedId,
          executionId: parsed?.executionId ?? '',
          type,
          value: doc._source.value,
          size: doc._source.size ?? 0,
          '@timestamp': doc._source['@timestamp'] ?? '',
        },
        index: doc._index,
        seqNo: doc._seq_no,
        primaryTerm: doc._primary_term,
      });
    });

    const missingIds = ids.filter((id) => !byId.has(id));
    if (missingIds.length === 0) {
      return byId;
    }

    const searchResponse = await this.deps.esClient.search<EsExecutionIo>({
      index: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
      ignore_unavailable: true,
      size: missingIds.length,
      seq_no_primary_term: true,
      ...(sourceFilter ? { _source: sourceFilter } : {}),
      query: { ids: { values: missingIds } },
    });

    searchResponse.hits.hits.forEach((hit) => {
      const id = hit._id;
      const source = hit._source;
      if (!id || !source || byId.has(id)) {
        return;
      }
      const parsed = parseExecutionIoId(id);
      const type = source.type ?? parsed?.type;
      if (!type) {
        return;
      }
      byId.set(id, {
        document: {
          id,
          executionId: source.executionId || parsed?.executionId || '',
          type,
          value: source.value,
          size: source.size ?? 0,
          '@timestamp': source['@timestamp'] ?? '',
        },
        index: hit._index ?? '',
        seqNo: hit._seq_no,
        primaryTerm: hit._primary_term,
      });
    });

    return byId;
  }

  /**
   * Reads input and output from step documents through the step client.
   * That client follows the configured step store, including its legacy index.
   * A failed request is thrown. These documents are the only copy of the payload,
   * so a miss here must not look like an absent input or output.
   */
  private async readStepExecutions(
    ioIds: string[],
    sourceIncludes?: string[]
  ): Promise<Map<string, IoHit>> {
    const byId = new Map<string, IoHit>();
    const parsed = ioIds.flatMap((id) => {
      const parts = parseExecutionIoId(id);
      return parts ? [{ id, ...parts }] : [];
    });
    if (parsed.length === 0) {
      return byId;
    }

    const requestedTypes = new Map<string, Set<ExecutionIoType>>();
    for (const entry of parsed) {
      const types = requestedTypes.get(entry.executionId) ?? new Set<ExecutionIoType>();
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
      const response = await this.deps.stepExecutionsDataClient.getByIds(group.executionIds, {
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

function sourceFilterFor(sourceIncludes?: string[]): { includes: string[] } | undefined {
  if (!sourceIncludes?.length) {
    return undefined;
  }
  return { includes: sourceIncludes };
}

/** `value.*` on an IO document is `input` / `output` on the step document. */
function stepSourceIncludes(
  types: Set<ExecutionIoType>,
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

type FoundMgetDoc<TSource> = estypes.GetGetResult<TSource> & {
  found: true;
  _source: TSource;
};

interface CoalescedStepPayload {
  executionId: string;
  hasInput: boolean;
  hasOutput: boolean;
  input?: EsExecutionIo['value'];
  output?: EsExecutionIo['value'];
  ioIds: string[];
}

/** One payload per step. A later write of the same side in this batch wins. */
function coalesceStepPayloads(
  documents: IdentifiedExecutionIoDocument[]
): Map<string, CoalescedStepPayload> {
  const groups = new Map<string, CoalescedStepPayload>();
  for (const document of documents) {
    const group = groups.get(document.executionId) ?? {
      executionId: document.executionId,
      hasInput: false,
      hasOutput: false,
      ioIds: [],
    };
    group.ioIds.push(document.id);
    if (document.type === 'input') {
      group.hasInput = true;
      group.input = document.value ?? null;
    } else {
      group.hasOutput = true;
      group.output = document.value ?? null;
    }
    groups.set(document.executionId, group);
  }
  return groups;
}

function isFoundMgetDoc<TSource>(
  doc: estypes.MgetResponseItem<TSource>
): doc is FoundMgetDoc<TSource> {
  return 'found' in doc && doc.found === true && doc._source != null && typeof doc._id === 'string';
}

function toBulkItemResponse(
  id: string,
  esItem: estypes.BulkResponse['items'][number] | undefined
): BulkItemResponse {
  const esResult = esItem?.update ?? esItem?.create ?? esItem?.index;
  if (!esResult) {
    return {
      id,
      index: '',
      error: { type: 'unknown_error', reason: 'Missing bulk response item' },
    };
  }

  return {
    id: esResult._id ?? id,
    error: esResult.error,
    index: esResult._index,
    seqNo: esResult._seq_no,
    primaryTerm: esResult._primary_term,
    result: esResult.result as BulkItemResult | undefined,
  };
}
