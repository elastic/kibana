/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type {
  ExternalSourceData,
  ExternalSourceResponse,
  ExternalSourceType,
} from '@kbn/alerting-v2-schemas';
import {
  createExternalSourceDataSchema,
  EXTERNAL_SOURCE_TYPES,
  externalSourceDataSchema,
  putExternalSourceDataSchema,
  updateExternalSourceDataSchema,
} from '@kbn/alerting-v2-schemas';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { stringifyZodError } from '@kbn/zod-helpers/v4';
import { treeifyError, type z } from '@kbn/zod/v4';
import { inject, injectable } from 'inversify';
import { withApm as withApmDecorator } from '../apm/with_apm_decorator';
import { applyPatch } from '../apply_patch';
import { buildSoSearch } from '../build_so_search';
import { ALERTING_ERROR_CODES, ALERTING_LOG_CODES } from '../errors/error_codes';
import {
  getExternalSourceAlreadyExistsMessage,
  getExternalSourceImmutableFieldsChangedMessage,
  getExternalSourceNotFoundMessage,
  getExternalSourceVersionConflictMessage,
  getInvalidExternalSourceDataMessage,
  type ExternalSourceValidationContext,
} from '../errors/external_source_error_messages';
import {
  ExternalSourceConnectorService,
  type ExternalSourceConnectorServiceContract,
} from '../services/external_source_connector_service/external_source_connector_service';
import { ExternalSourceSavedObjectServiceScopedToken } from '../services/external_source_saved_object_service/tokens';
import {
  ExternalSourceTypesService,
  type ExternalSourceTypesServiceContract,
} from '../services/external_source_types_service/external_source_types_service';
import type {
  ExternalSourceSavedObjectDoc,
  ExternalSourceSavedObjectServiceContract,
} from '../services/external_source_saved_object_service/types';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import type { Actor, UserServiceContract } from '../services/user_service/user_service';
import { UserService } from '../services/user_service/user_service';
import type {
  CreateExternalSourceParams,
  FindExternalSourcesParams,
  FindExternalSourcesResponse,
  UpdateExternalSourceParams,
  UpsertExternalSourceParams,
} from './types';
import {
  buildCreateExternalSourceAttributes,
  buildExternalSourceReferences,
  buildUpdateExternalSourceAttributes,
  getConnectorIdFromReferences,
  isExternalSourceType,
  mapExternalSourceSortField,
  toExternalSourceData,
  transformExternalSourceToApiResponse,
} from './utils';

const withApm = withApmDecorator('ExternalSourceClient');

const IMMUTABLE_EXTERNAL_SOURCE_FIELDS = ['kind', 'type'] as const;

const DEFAULT_PAGE = 1;
const DEFAULT_PER_PAGE = 20;

/**
 * CRUD for alert external sources: the configuration of one source of external alerts, such as a
 * Datadog connector that receives events.
 *
 * Creating an external source creates its receive-only connector, with outbound actions off, from
 * the external source `type`. The connector never changes afterwards, and deleting an external
 * source keeps it, because other flows may use it.
 *
 * The connector is stored twice: as the `connector_id` attribute and as a `connector` saved object
 * reference. Every write sets both. Every read takes the connector id from the reference, and falls
 * back to the attribute only when the reference is missing. The reference lets Kibana know the
 * connector is in use, so the connectors management page can warn before it is deleted.
 */
@injectable()
export class ExternalSourceClient {
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(ExternalSourceSavedObjectServiceScopedToken)
    private readonly externalSourceSavedObjectService: ExternalSourceSavedObjectServiceContract,
    @inject(UserService) private readonly userService: UserServiceContract,
    @inject(ExternalSourceConnectorService)
    private readonly connectorService: ExternalSourceConnectorServiceContract,
    @inject(ExternalSourceTypesService)
    private readonly typesService: ExternalSourceTypesServiceContract,
    @inject(LoggerServiceToken) loggerService: LoggerServiceContract
  ) {
    this.logger = loggerService.forSubsystem('externalSourceClient');
  }

  @withApm
  public async createExternalSource(
    params: CreateExternalSourceParams
  ): Promise<ExternalSourceResponse> {
    const { id, ...data } = this.parseExternalSourceData(
      createExternalSourceDataSchema,
      params.data,
      'create'
    );
    this.typesService.assertTypeAvailable(data.type);
    if (id !== undefined) {
      await this.assertExternalSourceIdAvailable(id);
    }
    return this.createValidatedExternalSource({ id, data });
  }

  /**
   * Creates the connector and the external source from validated data. The caller has already
   * checked that the type is available and that a supplied `id` is free.
   */
  private async createValidatedExternalSource({
    id,
    data,
  }: {
    id?: string;
    data: ExternalSourceData;
  }): Promise<ExternalSourceResponse> {
    const actor = await this.userService.getCurrentActor();
    const connectorId = await this.connectorService.create({
      type: data.type,
      name: data.metadata.name,
    });
    const attributes = buildCreateExternalSourceAttributes({
      data,
      connectorId,
      actor,
      now: new Date().toISOString(),
    });

    let createdId: string;
    try {
      ({ id: createdId } = await this.externalSourceSavedObjectService.create({
        attrs: attributes,
        references: buildExternalSourceReferences(connectorId),
        id,
      }));
    } catch (e) {
      await this.deleteConnectorQuietly(connectorId, id);
      // A concurrent create can still win the id after the check above.
      if (id && SavedObjectsErrorHelpers.isConflictError(e)) {
        throw this.alreadyExists(id);
      }
      throw e;
    }

    return transformExternalSourceToApiResponse({
      id: createdId,
      type: data.type,
      attributes,
      connectorId,
    });
  }

  @withApm
  public async getExternalSource({ id }: { id: string }): Promise<ExternalSourceResponse> {
    const { doc, type } = await this.getExistingExternalSource(id);
    return transformExternalSourceToApiResponse({
      id: doc.id,
      type,
      attributes: doc.attributes,
      connectorId: this.resolveConnectorId(doc),
    });
  }

  @withApm
  public async updateExternalSource(
    params: UpdateExternalSourceParams
  ): Promise<ExternalSourceResponse> {
    const patch = this.parseExternalSourceData(
      updateExternalSourceDataSchema,
      params.data,
      'update'
    );
    const actor = await this.userService.getCurrentActor();
    const { doc: existing, type: existingType } = await this.getExistingExternalSource(params.id);

    const merged = applyPatch(
      externalSourceDataSchema,
      toExternalSourceData(existing.attributes),
      patch
    );
    const data = this.parseExternalSourceData(externalSourceDataSchema, merged, 'update');

    return this.replaceExternalSource({ existing, type: existingType, data, actor });
  }

  /**
   * Creates the external source at `id`, with its connector, when it does not exist. Otherwise
   * replaces it with `data` and keeps its connector.
   */
  @withApm
  public async upsertExternalSource(
    params: UpsertExternalSourceParams
  ): Promise<{ externalSource: ExternalSourceResponse; created: boolean }> {
    const data = this.parseExternalSourceData(putExternalSourceDataSchema, params.data, 'upsert');
    const existing = await this.findExternalSource(params.id);

    if (!existing) {
      this.typesService.assertTypeAvailable(data.type);
      const externalSource = await this.createValidatedExternalSource({ id: params.id, data });
      return { externalSource, created: true };
    }

    // The kind, the type and the connector are fixed when the external source is created. The
    // error names the fields but not the stored values, so an unsupported stored type is not echoed.
    const changedFields = IMMUTABLE_EXTERNAL_SOURCE_FIELDS.filter(
      (field) => data[field] !== existing.attributes[field]
    );
    if (changedFields.length > 0) {
      throw Boom.conflict(getExternalSourceImmutableFieldsChangedMessage(changedFields), {
        code: ALERTING_ERROR_CODES.IMMUTABLE_FIELDS_CHANGED,
        details: { fields: changedFields },
      });
    }

    const actor = await this.userService.getCurrentActor();
    const externalSource = await this.replaceExternalSource({
      existing,
      type: data.type,
      data,
      actor,
    });
    return { externalSource, created: false };
  }

  @withApm
  public async deleteExternalSource({ id }: { id: string }): Promise<void> {
    // Read first so a source of an unsupported type is a 404 here too, matching get, update and find.
    await this.getExistingExternalSource(id);

    try {
      await this.externalSourceSavedObjectService.delete({ id });
    } catch (e) {
      throw this.mapNotFound(id, e);
    }
  }

  @withApm
  public async findExternalSources(
    params: FindExternalSourcesParams = {}
  ): Promise<FindExternalSourcesResponse> {
    const page = params.page ?? DEFAULT_PAGE;
    const perPage = params.perPage ?? DEFAULT_PER_PAGE;

    const result = await this.externalSourceSavedObjectService.find({
      page,
      perPage,
      search: buildSoSearch(params.search),
      sortField: mapExternalSourceSortField(params.sortField),
      sortOrder: params.sortOrder,
      connectorId: params.connectorId,
      // Sources of a type this Kibana does not support are left out, so `total` only counts the rest.
      types: params.type ? [params.type] : EXTERNAL_SOURCE_TYPES,
    });

    return {
      items: result.saved_objects.flatMap((doc) => {
        const { type } = doc.attributes;
        return isExternalSourceType(type)
          ? [
              transformExternalSourceToApiResponse({
                id: doc.id,
                type,
                attributes: doc.attributes,
                connectorId: this.resolveConnectorId(doc),
              }),
            ]
          : [];
      }),
      total: result.total,
      page,
      per_page: perPage,
    };
  }

  /**
   * Validates input with a Zod schema and throws a uniform `Boom.badRequest` on failure, so create
   * and update report validation issues the same way.
   */
  private parseExternalSourceData<T>(
    schema: z.ZodType<T>,
    data: unknown,
    context: ExternalSourceValidationContext
  ): T {
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw Boom.badRequest(
        getInvalidExternalSourceDataMessage(context, stringifyZodError(parsed.error)),
        {
          code: ALERTING_ERROR_CODES.INVALID_EXTERNAL_SOURCE_DATA,
          details: { context, errors: treeifyError(parsed.error) },
        }
      );
    }
    return parsed.data;
  }

  /**
   * Reads an external source and narrows its stored `type`. A source whose type this Kibana does
   * not support returns a 404, matching `find`, which leaves those sources out.
   */
  private async getExistingExternalSource(
    id: string
  ): Promise<{ doc: ExternalSourceSavedObjectDoc; type: ExternalSourceType }> {
    let doc: ExternalSourceSavedObjectDoc;
    try {
      doc = await this.externalSourceSavedObjectService.get(id);
    } catch (e) {
      throw this.mapNotFound(id, e);
    }

    const { type } = doc.attributes;
    if (!isExternalSourceType(type)) {
      throw this.notFound(id);
    }
    return { doc, type };
  }

  /**
   * Rejects a caller-supplied id that is taken, before the connector is created, so an ordinary
   * duplicate does not create and then roll back a connector and its API key.
   */
  private async assertExternalSourceIdAvailable(id: string): Promise<void> {
    const existing = await this.findExternalSource(id);
    if (existing) {
      throw this.alreadyExists(id);
    }
  }

  private alreadyExists(id: string): Boom.Boom {
    return Boom.conflict(getExternalSourceAlreadyExistsMessage(id), {
      code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_ALREADY_EXISTS,
      details: { external_source_id: id },
    });
  }

  private versionConflict(id: string): Boom.Boom {
    return Boom.conflict(getExternalSourceVersionConflictMessage(id), {
      code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_VERSION_CONFLICT,
      details: { external_source_id: id },
    });
  }

  private notFound(id: string): Boom.Boom {
    return Boom.notFound(getExternalSourceNotFoundMessage(id), {
      code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
      details: { external_source_id: id },
    });
  }

  /** Returns the external source, or `undefined` when it does not exist. */
  private async findExternalSource(id: string): Promise<ExternalSourceSavedObjectDoc | undefined> {
    try {
      return await this.externalSourceSavedObjectService.get(id);
    } catch (e) {
      if (e instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(e)) {
        return undefined;
      }
      throw e;
    }
  }

  /**
   * Deletes the connector of an external source that failed to save, without failing the request: a
   * leftover connector is logged instead of replacing the save error.
   */
  private async deleteConnectorQuietly(
    connectorId: string,
    externalSourceId?: string
  ): Promise<void> {
    try {
      await this.connectorService.delete(connectorId);
    } catch (e) {
      // The connector and its inbound credentials stay until an operator deletes them.
      this.logger.error({
        message: 'Failed to delete the connector of an external source',
        code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_CONNECTOR_DELETE_FAILED,
        labels: {
          connector_id: connectorId,
          ...(externalSourceId !== undefined ? { external_source_id: externalSourceId } : {}),
        },
        error: e,
      });
    }
  }

  /** Writes `data` over an existing external source, guarded by its saved object version. */
  private async replaceExternalSource({
    existing,
    type,
    data,
    actor,
  }: {
    existing: ExternalSourceSavedObjectDoc;
    type: ExternalSourceType;
    data: ExternalSourceData;
    actor: Actor | null;
  }): Promise<ExternalSourceResponse> {
    const { version } = existing;
    // Without the read's version, a concurrent write could be silently overwritten.
    if (version === undefined) {
      throw this.versionConflict(existing.id);
    }

    const connectorId = this.resolveConnectorId(existing);
    const attributes = buildUpdateExternalSourceAttributes({
      existing: existing.attributes,
      data,
      connectorId,
      actor,
      now: new Date().toISOString(),
    });

    try {
      await this.externalSourceSavedObjectService.update({
        id: existing.id,
        attrs: attributes,
        references: buildExternalSourceReferences(connectorId),
        version,
      });
    } catch (e) {
      if (SavedObjectsErrorHelpers.isConflictError(e)) {
        throw this.versionConflict(existing.id);
      }
      throw this.mapNotFound(existing.id, e);
    }

    return transformExternalSourceToApiResponse({
      id: existing.id,
      type,
      attributes,
      connectorId,
    });
  }

  private mapNotFound(id: string, e: unknown): unknown {
    if (e instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(e)) {
      return this.notFound(id);
    }
    return e;
  }

  /**
   * Returns the connector id from the `connector` reference. A missing reference is logged and
   * the stored attribute is used instead, since it is the only other copy.
   */
  private resolveConnectorId(doc: ExternalSourceSavedObjectDoc): string {
    const connectorId = getConnectorIdFromReferences(doc.references);
    if (connectorId !== undefined) {
      return connectorId;
    }

    this.logger.warn({
      message: 'External source has no connector reference; using the stored connector id',
      code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NOT_FOUND,
      labels: { external_source_id: doc.id, connector_id: doc.attributes.connector_id },
    });
    return doc.attributes.connector_id;
  }
}
