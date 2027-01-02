/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  BulkOperationContainer,
  BulkOperationType,
  EsqlQueryRequest,
  IndexResponse,
  IndicesIndexState,
  IndicesIndexTemplate,
  IndicesPutIndexTemplateIndexTemplateMapping,
  MappingProperty,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { last, mapValues, padStart } from 'lodash';
import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import type { TransportRequestOptions } from '@elastic/transport';
import { esql } from '@elastic/esql';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type {
  IndexStorageSettings,
  StorageClientBulkResponse,
  StorageClientDeleteResponse,
  StorageClientBulk,
  StorageClientDelete,
  StorageClientIndex,
  StorageClientIndexResponse,
  StorageClientSearch,
  StorageClientGet,
  StorageClientExistsIndex,
  StorageDocumentOf,
  StorageClientSearchResponse,
  StorageClientClean,
  StorageClientCleanResponse,
  StorageClientEsql,
  InternalIStorageClient,
  StorageTransportOptions,
} from '../..';
import { getSchemaVersion } from '../get_schema_version';
import { retryTransientEsErrors } from './retry_transient_es_errors';
import type { StorageMappingProperty } from '../../types';
import { BulkOperationError } from '../errors';

function getAliasName(name: string) {
  return name;
}

function getIndexPattern(name: string) {
  return `${name}-*`;
}

/** Creates names like: .my-index-0000001 */
function getIndexName(name: string, count: number) {
  const countId = padStart(count.toString(), 6, '0');
  return `${name}-${countId}`;
}

function getIndexTemplateName(name: string) {
  return `${name}`;
}

// TODO: this function is here to strip properties when we add back optional/multi-value
// which should be implemented in pipelines
function toElasticsearchMappingProperty(property: StorageMappingProperty): MappingProperty {
  return property;
}

function catchConflictError(error: Error) {
  if (
    isResponseError(error) &&
    error.statusCode === 400 &&
    error.body?.error?.type === 'resource_already_exists_exception'
  ) {
    return;
  }
  throw error;
}

function isNotFoundError(error: Error): error is errors.ResponseError & { statusCode: 404 } {
  return isResponseError(error) && error.statusCode === 404;
}

/**
 * The error `get` throws for a missing document or index. It keeps the shape the search-based
 * `get` threw before, so callers that check the status or the body keep working.
 */
function createNotFoundError() {
  return new errors.ResponseError({
    meta: {
      aborted: false,
      attempts: 1,
      connection: null,
      context: null,
      name: 'resource_not_found_exception',
      request: {} as unknown as DiagnosticResult['meta']['request'],
    },
    warnings: [],
    body: 'resource_not_found_exception',
    statusCode: 404,
  });
}

function assertOccPair(ifSeqNo: unknown, ifPrimaryTerm: unknown, operation: string) {
  if ((ifSeqNo != null) !== (ifPrimaryTerm != null)) {
    throw new Error(
      `${operation} OCC requires both if_seq_no and if_primary_term to be set together`
    );
  }
}

// ES|QL signals a missing index as a 400 `verification_exception` with
// `"Unknown index [<name>]"` instead of 404 — match it explicitly so we
// stay consistent with `search`/`get`'s missing-index handling.
export function isEsqlUnknownIndexError(error: unknown): boolean {
  if (!isResponseError(error as Error)) return false;
  const responseError = error as errors.ResponseError;
  if (responseError.statusCode !== 400) return false;
  const body = responseError.body as { error?: { type?: string; reason?: string } } | undefined;
  return (
    body?.error?.type === 'verification_exception' &&
    typeof body?.error?.reason === 'string' &&
    body.error.reason.includes('Unknown index')
  );
}

function isServerlessSettingsError(error: unknown): boolean {
  if (!isResponseError(error as Error)) {
    return false;
  }
  const reason: string = (error as errors.ResponseError).body?.error?.reason ?? '';
  return reason.includes('not available when running in serverless mode');
}

/*
 * When calling into Elasticsearch, the stack trace is lost.
 * If we create an error before calling, and append it to
 * any stack of the caught error, we get a more useful stack
 * trace.
 */
function wrapEsCall<T>(p: Promise<T>): Promise<T> {
  const error = new Error();
  return p.catch((caughtError) => {
    caughtError.stack += error.stack;
    throw caughtError;
  });
}

function optionalTransportArgs(
  transportOptions?: StorageTransportOptions
): [] | [TransportRequestOptions] {
  return transportOptions ? [transportOptions] : [];
}

export interface StorageIndexAdapterOptions<TApplicationType> {
  /**
   * If this callback is provided, it will be called on every _source before returned to the caller of the search or get methods.
   * This is useful for migrating documents from one version to another, or for transforming the document before returning it.
   * This should be used as rarely as possible - in most cases, new properties should be added as optional.
   */
  migrateSource?: (document: Record<string, unknown>) => TApplicationType;
  /**
   * When true, index settings (e.g. `number_of_shards`, `auto_expand_replicas`)
   * are omitted from index templates because Serverless ES does not support them
   * on user-visible indices.
   *
   * Detection is three-tiered:
   * 1. Explicit - this option is used when provided.
   * 2. Proactive - `esClient.info()` is called to check `build_flavor`.
   * 3. Reactive - if both above are unavailable, the adapter catches
   *    the `illegal_argument_exception` on the first write and retries.
   */
  isServerless?: boolean;
}

/**
 * Adapter for writing and reading documents to/from Elasticsearch,
 * using plain indices.
 *
 * Index management is lazy — no resources are created at construction time.
 *
 * - **Writes** (`index`, `bulk`): ensure the index template, backing index,
 *   and mappings all exist and are up-to-date before executing.
 * - **Reads** (`search`, `get`): ensure mappings are up-to-date before
 *   executing.
 *
 * Mapping updates are applied in-place via `putMapping` on the existing
 * write index — no rollover is performed. This supports additive schema
 * changes (new fields, new sub-fields) but not incompatible ones
 * (type changes, field removal).
 *
 * TODO:
 * - Schema upgrades w/ fallbacks (rollover + reindex for incompatible changes)
 */
export class StorageIndexAdapter<
  TStorageSettings extends IndexStorageSettings,
  TApplicationType extends Partial<StorageDocumentOf<TStorageSettings>>,
> {
  private static readonly INDEX_SETTINGS = {
    auto_expand_replicas: '0-1',
    number_of_shards: 1,
  } as const;

  private readonly logger: Logger;
  private updateMappingsPromise: Promise<void> | undefined;
  private serverlessCheck: Promise<boolean | undefined> | undefined;
  private reportedMultipleIndices = false;
  private isServerless: boolean | undefined;

  constructor(
    private readonly esClient: ElasticsearchClient,
    logger: Logger,
    private readonly storage: TStorageSettings,
    private readonly options: StorageIndexAdapterOptions<TApplicationType> = {}
  ) {
    this.logger = logger.get('storage').get(this.storage.name);
    this.isServerless = options.isServerless;
  }

  /**
   * Probes the ES cluster via `info()` to determine if we're running
   * against Serverless ES. The result is cached for the lifetime of
   * this adapter instance. Returns `undefined` when the check cannot
   * be performed (e.g. missing method on a mock client, or
   * insufficient privileges).
   */
  private detectServerless(): Promise<boolean | undefined> {
    if (!this.serverlessCheck) {
      this.serverlessCheck = (async () => {
        try {
          const info = await this.esClient.info();
          return info.version.build_flavor === 'serverless';
        } catch {
          return undefined;
        }
      })();
    }
    return this.serverlessCheck;
  }

  private getSearchIndexPattern(): string {
    return `${getAliasName(this.storage.name)}`;
  }

  private getWriteTarget(): string {
    return getAliasName(this.storage.name);
  }

  private async createOrUpdateIndexTemplate(): Promise<void> {
    const version = getSchemaVersion(this.storage);

    const mappings: IndicesPutIndexTemplateIndexTemplateMapping['mappings'] = {
      _meta: { version },
      dynamic: 'strict',
      properties: {
        ...mapValues(this.storage.schema.properties, toElasticsearchMappingProperty),
      },
    };

    const aliases: IndicesPutIndexTemplateIndexTemplateMapping['aliases'] = {
      [getAliasName(this.storage.name)]: {
        is_write_index: true,
      },
    };

    const putTemplate = (includeSettings: boolean) =>
      this.retryBootstrap('index template creation', () =>
        this.esClient.indices.putIndexTemplate({
          name: getIndexTemplateName(this.storage.name),
          create: false,
          allow_auto_create: false,
          index_patterns: getIndexPattern(this.storage.name),
          _meta: { version },
          ...(this.storage.priority !== undefined ? { priority: this.storage.priority } : {}),
          template: {
            ...(includeSettings ? { settings: StorageIndexAdapter.INDEX_SETTINGS } : {}),
            mappings,
            aliases,
          },
        })
      ).catch(catchConflictError);

    const serverless = this.isServerless ?? (await this.detectServerless());
    if (serverless !== undefined) {
      await putTemplate(!serverless);
      return;
    }

    try {
      await putTemplate(true);
      this.isServerless = false;
    } catch (error) {
      if (isServerlessSettingsError(error)) {
        this.isServerless = true;
        this.logger.debug(
          'Index settings are unavailable (serverless ES); retrying template without settings'
        );
        await putTemplate(false);
      } else {
        throw error;
      }
    }
  }

  private async getExistingIndexTemplate(): Promise<IndicesIndexTemplate | undefined> {
    return await this.retryBootstrap('index template lookup', () =>
      this.esClient.indices.getIndexTemplate({
        name: getIndexTemplateName(this.storage.name),
      })
    )
      .then((templates) => templates.index_templates[0]?.index_template)
      .catch((error) => {
        if (isNotFoundError(error)) {
          return undefined;
        }
        throw error;
      });
  }

  /**
   * Resolves the write index behind the storage alias from a single `indices.get` call, so the
   * index name and its state always come from the same cluster state. Deriving them from separate
   * `getAlias` + `get` calls let a concurrent index creation return an index name with no state.
   */
  private async getCurrentWriteIndex(): Promise<
    { name: string; state: IndicesIndexState } | undefined
  > {
    return (await this.resolveAlias()).writeIndex;
  }

  /** The indices the storage alias resolves to, and which of them is the write index. */
  private async resolveAlias(): Promise<{
    writeIndex: { name: string; state: IndicesIndexState } | undefined;
    indexNames: string[];
  }> {
    const aliasName = getAliasName(this.storage.name);

    const indices = await this.retryBootstrap('write index lookup', () =>
      this.esClient.indices.get({
        // An alias resolves to its indices, hidden or not, without any wildcard expansion.
        index: aliasName,
      })
    ).catch((error) => {
      if (isNotFoundError(error)) {
        return {};
      }
      throw error;
    });

    const indexNames = Object.keys(indices).sort();
    this.checkSingleBackingIndex(indexNames);

    const writeIndex = Object.entries(indices).find(
      ([, state]) => state.aliases?.[aliasName]?.is_write_index === true
    );

    return {
      writeIndex: writeIndex ? { name: writeIndex[0], state: writeIndex[1] } : undefined,
      indexNames,
    };
  }

  /**
   * `get`, `delete` and bulk `delete` address a document by `_id`, which only works while the
   * alias resolves to exactly 1 index. The adapter never rolls over, so more than 1 index means
   * something outside the adapter changed the alias. This logs the indices once per adapter;
   * {@link assertSingleBackingIndex} makes each delete fail.
   */
  private checkSingleBackingIndex(indexNames: string[]) {
    if (indexNames.length <= 1 || this.reportedMultipleIndices) {
      return;
    }
    this.reportedMultipleIndices = true;
    this.logger.error(
      `${this.describeMultipleIndices(indexNames)} ` +
        `Reads by id (get) and deletes (delete, bulk delete) fail until only 1 index remains behind the alias.`
    );
  }

  /**
   * Fails a delete while the alias resolves to more than 1 index. The delete would only reach the
   * write index and report a document in an older index as not found while it still exists.
   */
  private assertSingleBackingIndex(indexNames: string[], operation: string) {
    if (indexNames.length > 1) {
      throw new Error(
        `${operation} refused: ${this.describeMultipleIndices(indexNames)} Nothing was deleted.`
      );
    }
  }

  /**
   * Fails a delete when the alias resolves to 1 index that isn't marked `is_write_index: true`.
   * Elasticsearch still writes through a single-index alias without the flag, but the adapter
   * always sets it, so a missing flag means something outside the adapter changed the alias.
   * Reporting the document as not found would hide that while `get` can still find it.
   */
  private assertWriteIndex<TWriteIndex>(
    writeIndex: TWriteIndex | undefined,
    indexNames: string[],
    operation: string
  ): asserts writeIndex is TWriteIndex {
    if (!writeIndex) {
      throw new Error(
        `${operation} refused: Storage alias [${getAliasName(
          this.storage.name
        )}] resolves to [${indexNames.join(
          ', '
        )}], but no index is marked as its write index (is_write_index: true). Nothing was deleted.`
      );
    }
  }

  private describeMultipleIndices(indexNames: string[]) {
    return `Storage alias [${getAliasName(this.storage.name)}] resolves to ${
      indexNames.length
    } indices [${indexNames.join(', ')}], but it must resolve to exactly 1.`;
  }

  private async getExistingIndices() {
    return this.retryBootstrap('index listing', () =>
      this.esClient.indices.get({
        index: getIndexPattern(this.storage.name),
        allow_no_indices: true,
        // Default expansion is `open`, which skips hidden indices. This listing is what
        // `clean()` deletes, so a hidden backing index would otherwise be left in place.
        expand_wildcards: ['open', 'hidden'],
      })
    );
  }

  /**
   * Wraps a bootstrap call with the shared error context and a retry of transient Elasticsearch
   * errors. Only index management runs through this: document reads and writes stay with the
   * caller, which owns their retry semantics.
   */
  private retryBootstrap<T>(
    operation: string,
    esCall: () => Promise<T>,
    { retryOnResult }: { retryOnResult?: (result: T) => string | undefined } = {}
  ): Promise<T> {
    return wrapEsCall(
      retryTransientEsErrors(operation, esCall, { logger: this.logger, retryOnResult })
    );
  }

  private async createIndex(): Promise<void> {
    const writeIndex = await this.getCurrentWriteIndex();

    const indexName = getIndexName(
      this.storage.name,
      writeIndex ? parseInt(last(writeIndex.name.split('-'))!, 10) : 1
    );

    await this.retryBootstrap('index creation', () =>
      this.esClient.indices.create({
        index: indexName,
      })
    ).catch(catchConflictError);
  }

  private async updateMappingsOfExistingIndex({ name }: { name: string }) {
    const simulateIndexTemplateResponse = await this.retryBootstrap(
      'index template simulation',
      () =>
        this.esClient.indices.simulateIndexTemplate({
          name: getIndexName(this.storage.name, 999999),
        }),
      {
        retryOnResult: (response) =>
          response.template?.mappings
            ? undefined
            : `template simulation for storage [${this.storage.name}] did not include mappings`,
      }
    );

    const mappings = simulateIndexTemplateResponse.template?.mappings;
    if (!mappings) {
      throw new Error(
        `Index template simulation for storage [${this.storage.name}] returned no mappings`
      );
    }

    await this.retryBootstrap('mapping update', () =>
      this.esClient.indices.putMapping({ index: name, ...mappings })
    );
  }

  private async updateMappingsIfNeeded(): Promise<void> {
    const expectedSchemaVersion = getSchemaVersion(this.storage);

    const writeIndex = await this.getCurrentWriteIndex();
    if (!writeIndex) {
      return;
    }

    if (writeIndex.state.mappings?._meta?.version !== expectedSchemaVersion) {
      this.logger.debug(
        `Updating index template and mappings of existing index due to schema version mismatch`
      );
      await this.createOrUpdateIndexTemplate();
      await this.updateMappingsOfExistingIndex({ name: writeIndex.name });
    }
  }

  /**
   * Validates whether:
   * - an index template exists
   * - the index template has the right version (if not, update it)
   * - the index exists (if it doesn't, create it)
   * - the index has the right version (if not, update it)
   */
  private async validateComponentsBeforeWriting<T>(
    cb: (resolved: {
      indexNames: string[];
      writeIndex: { name: string; state: IndicesIndexState } | undefined;
    }) => Promise<T>
  ): Promise<T> {
    const expectedSchemaVersion = getSchemaVersion(this.storage);
    await this.createOrUpdateIndexTemplate();

    const { writeIndex, indexNames } = await this.resolveAlias();
    if (!writeIndex) {
      this.logger.debug(`Creating index`);
      await this.createIndex();
    } else {
      if (writeIndex.state.mappings?._meta?.version !== expectedSchemaVersion) {
        this.logger.debug(`Updating mappings of existing index due to schema version mismatch`);
        await this.updateMappingsOfExistingIndex({
          name: writeIndex.name,
        });
      }
    }

    return await cb({ indexNames, writeIndex });
  }

  private async ensureMappingsBeforeReading<T>(cb: () => Promise<T>): Promise<T> {
    if (!this.updateMappingsPromise) {
      this.updateMappingsPromise = this.updateMappingsIfNeeded().catch((error) => {
        this.updateMappingsPromise = undefined;
        throw error;
      });
    }

    await this.updateMappingsPromise;
    return cb();
  }

  private search: StorageClientSearch<TApplicationType> = async (request, transportOptions) => {
    return this.ensureMappingsBeforeReading(async () => {
      const searchRequest = {
        ...request,
        index: this.getSearchIndexPattern(),
        allow_no_indices: true,
      };
      return (await wrapEsCall(
        this.esClient
          .search(searchRequest, ...optionalTransportArgs(transportOptions))
          .then((response) => {
            return {
              ...response,
              hits: {
                ...response.hits,
                hits: response.hits.hits.map((hit) => ({
                  ...hit,
                  _source: this.maybeMigrateSource(hit._source),
                })),
              },
            };
          })
          .catch((error): StorageClientSearchResponse<TApplicationType, any> => {
            if (isNotFoundError(error)) {
              return {
                _shards: {
                  failed: 0,
                  successful: 0,
                  total: 0,
                },
                hits: {
                  hits: [],
                  total: {
                    relation: 'eq',
                    value: 0,
                  },
                },
                timed_out: false,
                took: 0,
              };
            }
            throw error;
          })
      )) as unknown as ReturnType<StorageClientSearch<TApplicationType>>;
    });
  };

  private index: StorageClientIndex<TApplicationType> = async (
    { id, refresh = 'wait_for', ...request },
    transportOptions
  ): Promise<StorageClientIndexResponse> => {
    const attemptIndex = async (): Promise<IndexResponse> => {
      const indexResponse = await wrapEsCall(
        this.esClient.index(
          {
            ...request,
            id,
            refresh,
            index: this.getWriteTarget(),
            require_alias: true,
          },
          ...optionalTransportArgs(transportOptions)
        )
      );

      return indexResponse;
    };

    return this.validateComponentsBeforeWriting(attemptIndex).then(async (response) => {
      this.logger.debug(() => `Indexed document ${id} into ${response._index}`);

      return response;
    });
  };

  private bulk: StorageClientBulk<TApplicationType> = (
    { operations, refresh = 'wait_for', throwOnFail = false, ...request },
    transportOptions
  ): Promise<StorageClientBulkResponse> => {
    if (operations.length === 0) {
      this.logger.debug(`Bulk request with 0 operations is a noop`);
      return Promise.resolve({
        errors: false,
        items: [],
        took: 0,
        ingest_took: 0,
      });
    }

    this.logger.debug(`Processing ${operations.length} bulk operations`);

    const bulkOperations = operations.flatMap((operation): BulkOperationContainer[] => {
      if ('index' in operation) {
        const { if_seq_no: ifSeqNo, if_primary_term: ifPrimaryTerm } = operation.index;
        const hasSeqNo = ifSeqNo != null;
        const hasPrimaryTerm = ifPrimaryTerm != null;
        if (hasSeqNo !== hasPrimaryTerm) {
          throw new Error(
            'Bulk index OCC requires both if_seq_no and if_primary_term to be set together'
          );
        }

        return [
          {
            index: {
              _id: operation.index._id,
              ...(hasSeqNo && hasPrimaryTerm
                ? { if_seq_no: ifSeqNo, if_primary_term: ifPrimaryTerm }
                : {}),
            },
          },
          operation.index.document as {},
        ];
      }

      if ('delete' in operation) {
        const { _id: id, if_seq_no: ifSeqNo, if_primary_term: ifPrimaryTerm } = operation.delete;
        assertOccPair(ifSeqNo, ifPrimaryTerm, 'Bulk delete');
        return [
          {
            delete: {
              _id: id,
              ...(ifSeqNo != null ? { if_seq_no: ifSeqNo, if_primary_term: ifPrimaryTerm } : {}),
            },
          },
        ];
      }

      if ('create' in operation) {
        return [
          {
            create: {
              _id: operation.create._id,
            },
          },
          operation.create.document as {},
        ];
      }

      return [operation];
    });

    const hasDelete = operations.some((operation) => 'delete' in operation);

    const attemptBulk = async ({
      indexNames,
      writeIndex,
    }: {
      indexNames: string[];
      writeIndex: { name: string; state: IndicesIndexState } | undefined;
    }) => {
      // With no index yet, the index was just created with its write alias, so there is
      // nothing to check.
      if (hasDelete && indexNames.length > 0) {
        this.assertSingleBackingIndex(indexNames, 'Bulk delete');
        this.assertWriteIndex(writeIndex, indexNames, 'Bulk delete');
      }
      return wrapEsCall(
        this.esClient.bulk(
          {
            ...request,
            refresh,
            operations: bulkOperations,
            index: this.getWriteTarget(),
            require_alias: true,
          },
          ...optionalTransportArgs(transportOptions)
        )
      );
    };

    return this.validateComponentsBeforeWriting(attemptBulk).then(async (response) => {
      // Check for errors and throw if throwOnFail is true
      if (throwOnFail) {
        const erroredItems = response.items.filter((item) => {
          const operation = Object.keys(item)[0] as BulkOperationType;
          return item[operation]?.error;
        });
        if (erroredItems.length > 0) {
          throw new BulkOperationError(
            `Bulk operation failed for ${erroredItems.length} out of ${
              response.items.length
            } items: ${JSON.stringify(erroredItems)}`,
            response
          );
        }
      }
      return response;
    });
  };

  private clean: StorageClientClean = async (): Promise<StorageClientCleanResponse> => {
    const allIndices = await this.getExistingIndices();
    const hasIndices = Object.keys(allIndices).length > 0;
    // Delete all indices
    await Promise.all(
      Object.keys(allIndices).map((index) =>
        wrapEsCall(
          this.esClient.indices.delete({
            index,
          })
        )
      )
    );
    // Delete the index template
    const template = await this.getExistingIndexTemplate();
    const hasTemplate = !!template;
    if (template) {
      await wrapEsCall(
        this.esClient.indices.deleteIndexTemplate({
          name: getIndexTemplateName(this.storage.name),
        })
      );
    }

    return {
      acknowledged: true,
      result: hasIndices || hasTemplate ? 'deleted' : 'noop',
    };
  };

  /**
   * Deletes by `_id` directly, so an unrefreshed document is deleted too. The write index is
   * resolved first: a delete must never target a missing alias, because Elasticsearch could then
   * auto-create a concrete index under the alias name. It returns `not_found` only when the alias
   * resolves to no index. It throws, and deletes nothing, while the alias resolves to more than 1
   * index or to an index that isn't marked as the write index.
   *
   * A versioned delete (`if_seq_no` + `if_primary_term`) of a document that no longer exists
   * throws a 409, not `not_found`: Elasticsearch treats a missing document as a version conflict.
   */
  private delete: StorageClientDelete = async (
    { id, refresh = 'wait_for', if_seq_no: ifSeqNo, if_primary_term: ifPrimaryTerm, ...request },
    transportOptions
  ): Promise<StorageClientDeleteResponse> => {
    assertOccPair(ifSeqNo, ifPrimaryTerm, 'Delete');
    this.logger.debug(`Deleting document with id ${id}`);

    const { writeIndex, indexNames } = await this.resolveAlias();
    if (indexNames.length === 0) {
      return { acknowledged: true, result: 'not_found' };
    }
    this.assertSingleBackingIndex(indexNames, 'Delete');
    this.assertWriteIndex(writeIndex, indexNames, 'Delete');

    try {
      await wrapEsCall(
        this.esClient.delete(
          {
            ...request,
            refresh,
            id,
            index: writeIndex.name,
            ...(ifSeqNo != null ? { if_seq_no: ifSeqNo, if_primary_term: ifPrimaryTerm } : {}),
          },
          ...optionalTransportArgs(transportOptions)
        )
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return { acknowledged: true, result: 'not_found' };
      }
      throw error;
    }

    return { acknowledged: true, result: 'deleted' };
  };

  /**
   * A realtime GET by `_id` through the alias. It sees a document as soon as it is written, and it
   * returns `_seq_no` and `_primary_term` for versioned writes. A missing document or index throws
   * the same 404 `ResponseError` as before, so `isNotFoundError` checks keep working.
   */
  private get: StorageClientGet<TApplicationType> = async (
    { id, ...request },
    transportOptions
  ) => {
    return this.ensureMappingsBeforeReading(async () => {
      const response = await wrapEsCall(
        this.esClient.get<TApplicationType>(
          {
            ...request,
            id,
            index: getAliasName(this.storage.name),
          },
          ...optionalTransportArgs(transportOptions)
        )
      ).catch((error) => {
        if (isNotFoundError(error)) {
          throw createNotFoundError();
        }
        throw error;
      });

      if (!response.found) {
        throw createNotFoundError();
      }

      return {
        ...response,
        found: true as const,
        _seq_no: response._seq_no!,
        _primary_term: response._primary_term!,
        _source: this.maybeMigrateSource(response._source),
      };
    });
  };

  private maybeMigrateSource = (_source: unknown): TApplicationType => {
    // check whether source is an object, if not fail
    if (typeof _source !== 'object' || _source === null) {
      throw new Error(`Source must be an object, got ${typeof _source}`);
    }
    if (this.options.migrateSource) {
      return this.options.migrateSource(_source as Record<string, unknown>);
    }
    return _source as TApplicationType;
  };

  /**
   * Checks whether the backing index exists. No mapping
   * reconciliation is performed.
   */
  private existsIndex: StorageClientExistsIndex = () => {
    return this.esClient.indices.exists({
      index: this.getSearchIndexPattern(),
    });
  };

  /**
   * @see {@link StorageClientEsql}
   */

  private esql: StorageClientEsql = (
    { pipeline, metadata, filter, drop_null_columns = true, migrateSource = true, setOptions },
    transportOptions
  ) =>
    this.ensureMappingsBeforeReading(async () => {
      const emptyResponse: ESQLSearchResponse = { columns: [], values: [] };

      // Build the adapter-owned FROM clause; callers supply only the pipeline.
      const fromQuery =
        metadata && metadata.length > 0
          ? esql.from([this.getSearchIndexPattern()], metadata)
          : esql.from([this.getSearchIndexPattern()]);

      // Prepend any SET options (e.g. unmapped_fields="LOAD") before the FROM clause.
      if (setOptions) {
        for (const [key, value] of Object.entries(setOptions)) {
          fromQuery.addSetCommand(key, value);
        }
      }

      const { query: fromStr } = fromQuery.toRequest();
      const { query: pipelineStr, params } = pipeline.toRequest();

      // Reject pipelines that include their own FROM. The adapter owns the
      // FROM clause; chaining `FROM <ours> | FROM <theirs>` is invalid ES|QL
      // and would surface as an opaque 400 from ES.
      if (/^\s*FROM\b/i.test(pipelineStr)) {
        throw new Error(
          `StorageClientEsql: pipeline must not start with a FROM clause; the storage adapter owns the FROM. Got: ${pipelineStr.slice(
            0,
            80
          )}`
        );
      }

      const query = `${fromStr} | ${pipelineStr}`;

      try {
        const esqlRequest = {
          query,
          ...(params && params.length > 0 ? { params } : {}),
          ...(filter !== undefined ? { filter } : {}),
          drop_null_columns,
          format: 'json' as const,
        } as unknown as EsqlQueryRequest;
        const response = (await wrapEsCall(
          this.esClient.esql.query(esqlRequest, ...optionalTransportArgs(transportOptions))
        )) as unknown as ESQLSearchResponse;

        if (migrateSource && this.options.migrateSource && metadata?.includes('_source')) {
          const sourceIdx = response.columns.findIndex((c) => c.name === '_source');
          if (sourceIdx >= 0) {
            response.values = response.values.map((row) => {
              const copy = [...row];
              copy[sourceIdx] = this.options.migrateSource!(
                copy[sourceIdx] as Record<string, unknown>
              );
              return copy;
            });
          }
        }

        return response;
      } catch (error) {
        if (isNotFoundError(error) || isEsqlUnknownIndexError(error)) return emptyResponse;
        throw error;
      }
    });

  getClient(): InternalIStorageClient<TApplicationType> {
    return {
      bulk: this.bulk,
      delete: this.delete,
      clean: this.clean,
      index: this.index,
      search: this.search,
      get: this.get,
      existsIndex: this.existsIndex,
      esql: this.esql,
      reconcileMappings: () => this.updateMappingsIfNeeded(),
    };
  }
}

export type SimpleStorageIndexAdapter<TStorageSettings extends IndexStorageSettings> =
  StorageIndexAdapter<TStorageSettings, StorageDocumentOf<TStorageSettings>>;
