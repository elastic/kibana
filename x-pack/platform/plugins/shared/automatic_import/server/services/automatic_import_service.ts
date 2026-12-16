/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import assert from 'assert';
import { ReplaySubject, type Subject } from 'rxjs';
import type {
  AnalyticsServiceSetup,
  Logger,
  LoggerFactory,
  SavedObject,
  SavedObjectsDeleteOptions,
  SavedObjectsFindResponse,
  SavedObjectsServiceSetup,
  SavedObjectsClient,
  ElasticsearchClient,
  CoreSetup,
  KibanaRequest,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { estypes } from '@elastic/elasticsearch';
import type { Pipeline } from '@kbn/ingest-pipelines-plugin/common/types';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { IFieldsMetadataClient } from '@kbn/fields-metadata-plugin/server/services/fields_metadata/types';
import { isEqual } from 'lodash';
import type {
  ApplyDataStreamEditsResponse,
  IntegrationResponse,
  DataStreamResponse,
  TaskStatus,
  InputType,
  DataStreamEditsFailure,
  DataStreamEditsOutcome,
  DataStreamEditsSubmittedPayload,
  DataStreamResults,
  FieldTypeChange,
  FieldTypeError,
  PipelineErrors,
} from '../../common';
import {
  AutomaticImportTelemetryEventType,
  getConvertType,
  getGeneratedConvertTypes,
  isSupportedFieldType,
  readBackFieldTypeProcessors,
  stripFieldTypeProcessors,
  syncFieldTypeProcessors,
} from '../../common';
import type {
  IntegrationAttributes,
  DataStreamAttributes,
  ChangelogEntry,
  ApprovedFieldType,
  FieldTypeOverride,
} from './saved_objects/schemas/types';
import type { SupportedFieldType } from '../../common/field_type_compatibility';
import type { AddSamplesToDataStreamParams as SamplesToDataStreamParams } from './samples_index/index_service';
import { AutomaticImportSamplesIndexService } from './samples_index/index_service';
import type { FieldMappingEntry, IntegrationName } from './saved_objects/saved_objects_service';
import { AutomaticImportSavedObjectService } from './saved_objects/saved_objects_service';
import { integrationSavedObjectType } from './saved_objects/integration';
import { dataStreamSavedObjectType } from './saved_objects/data_stream';
import type { DataStreamTaskParams } from './task_manager/task_manager_service';
import { TaskManagerService } from './task_manager/task_manager_service';
import type {
  ApproveIntegrationParams,
  CreateDataStreamParams,
  CreateUpdateIntegrationParams,
} from '../routes/types';
import { DATA_STREAM_SAVED_OBJECT_TYPE, TASK_STATUSES } from './saved_objects/constants';
import type { BuildIntegrationPackageResult } from './build_integration/build_integration_service';
import { buildIntegrationPackage } from './build_integration/build_integration_service';
import { generateFieldMappings } from './build_integration/fields';
import { validateFieldMappings } from './build_integration/validate_fields';
import {
  applyFieldTypeOverrides,
  collectRuleErrors,
  mergeFieldTypeChanges,
  refreshFieldTypeOverrides,
} from './field_types/field_type_overrides';
import { collectConversionErrors } from './field_types/field_type_conversion_checks';
import { describeHandledFailure, getHandledFailureText } from './field_types/handled_failures';
import {
  collectApprovedChangeErrors,
  findRemovedApprovedFields,
  mergeApprovedFieldTypes,
  pinApprovedFieldTypes,
  toApprovedFieldTypes,
} from './field_types/approved_field_types';
import type { FailedSample } from '../agents/tools/pipeline_utils';
import { groupErrors, processSimulationResults } from '../agents/tools/pipeline_utils';
import { MAX_TELEMETRY_FIELD_ERROR_ISSUES, MAX_TELEMETRY_TYPE_CHANGES } from '../telemetry/events';
import { describeTypeChanges } from '../telemetry/describe_type_changes';
import { isSecurityExceptionError } from '../routes/utils';

const MAX_PERSISTED_PREVIEW_DOCUMENTS = 100;
const MAX_INGEST_PIPELINE_PROCESSORS = 10_000;
const MAX_PIPELINE_ERROR_GROUPS = 10;
// A verbose simulate returns a copy of the document after every processor, so its size grows with
// the processor count.
const MAX_PROCESSORS_FOR_FAILING_TAGS = 500;
// Verbose simulation returns a document per processor and sample, so it only runs for a few
// samples. The others are blamed by which converted values they left unconverted.
const MAX_SAMPLES_FOR_FAILING_TAGS = 20;

/**
 * Derives the integration status from its data streams.
 * - 'failed' if integration previously had data streams but all were deleted
 * - 'approved' if all data streams are completed and there is at least one
 * - 'completed' if all data streams are completed
 * - 'failed' if any data stream has failed
 * - 'processing' if any data stream is processing
 * - 'pending' otherwise (no data streams or all pending)
 */
function deriveIntegrationStatus(
  integration: IntegrationAttributes,
  dataStreams: DataStreamAttributes[]
): TaskStatus {
  if (dataStreams.length === 0) {
    return 'failed' as TaskStatus;
  }

  const statuses = dataStreams.map((ds) => ds.job_info?.status);

  if (statuses.some((s) => s === TASK_STATUSES.failed)) {
    return 'failed' as TaskStatus;
  }
  if (statuses.some((s) => s === TASK_STATUSES.processing)) {
    return 'processing' as TaskStatus;
  }
  if (statuses.every((s) => s === TASK_STATUSES.completed)) {
    if (integration.status === TASK_STATUSES.approved) {
      return 'approved' as TaskStatus;
    }
    return 'completed' as TaskStatus;
  }
  return 'pending' as TaskStatus;
}

type SupportedFieldTypeOverride = FieldTypeOverride & { type: SupportedFieldType };

// Stored overrides may keep a type that was later dropped from the supported list. The API only
// returns supported types.
const toSupportedOverrides = (
  overrides: readonly FieldTypeOverride[]
): SupportedFieldTypeOverride[] =>
  overrides.filter((override): override is SupportedFieldTypeOverride =>
    isSupportedFieldType(override.type)
  );

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const unwrapPipelineDoc = (doc: unknown): Record<string, unknown> | undefined => {
  if (!isPlainObject(doc)) {
    return undefined;
  }
  if (isPlainObject(doc._source)) {
    return doc._source;
  }
  if (isPlainObject(doc.doc) && isPlainObject(doc.doc._source)) {
    return doc.doc._source;
  }
  return doc;
};

const parseIngestPipeline = (ingestPipeline: string | Record<string, unknown>): Pipeline => {
  let pipelineObject: unknown;
  try {
    pipelineObject =
      typeof ingestPipeline === 'string' ? (JSON.parse(ingestPipeline) as unknown) : ingestPipeline;
  } catch (e) {
    throw new Error(`Invalid ingest pipeline JSON: ${(e as Error).message}`);
  }

  if (!isPlainObject(pipelineObject)) {
    throw new Error('Invalid ingest pipeline: expected a JSON object');
  }
  const { processors } = pipelineObject;
  if (!Array.isArray(processors)) {
    throw new Error('Invalid ingest pipeline: "processors" must be an array');
  }
  if (processors.length > MAX_INGEST_PIPELINE_PROCESSORS) {
    throw new Error(
      `Invalid ingest pipeline: "processors" must contain at most ${MAX_INGEST_PIPELINE_PROCESSORS} entries`
    );
  }
  if (!processors.every(isPlainObject)) {
    throw new Error('Invalid ingest pipeline: every processor must be an object');
  }
  return pipelineObject as unknown as Pipeline;
};

/** One entry per sample, in order, with `undefined` for samples the pipeline failed on outright. */
const getSimulatedDocuments = (
  response: estypes.IngestSimulateResponse
): Array<Record<string, unknown> | undefined> =>
  (response.docs ?? []).map((doc) => doc?.doc?._source as Record<string, unknown> | undefined);

const compactDocuments = (
  documents: Array<Record<string, unknown> | undefined>
): Array<Record<string, unknown>> =>
  documents.filter((document): document is Record<string, unknown> => document !== undefined);

/**
 * Samples the pipeline failed on: an error from Elasticsearch, a dropped document, or one the
 * standard `on_failure` handler marked. A parsed `error` field on its own isn't a failure.
 */
const getPipelineFailures = (
  response: estypes.IngestSimulateResponse,
  samples: string[]
): FailedSample[] =>
  response.docs.flatMap((doc, sampleIndex): FailedSample[] => {
    const sample = samples[sampleIndex];
    if (!doc) return [{ sampleIndex, sample, error: 'Document was dropped by the pipeline' }];
    if (doc.error) {
      const error = doc.error.reason ?? doc.error.type ?? JSON.stringify(doc.error);
      return [{ sampleIndex, sample, error }];
    }
    const handledFailure = describeHandledFailure(doc.doc?._source);
    return handledFailure === undefined ? [] : [{ sampleIndex, sample, error: handledFailure }];
  });

interface ApplyDataStreamEditsParams {
  integrationId: string;
  dataStreamId: string;
  ingestPipeline: string | Record<string, unknown>;
  changes: FieldTypeChange[];
  version: string;
  dryRun: boolean;
  acknowledgeBreakingChanges?: boolean;
  esClient: ElasticsearchClient;
  fieldsMetadataClient: IFieldsMetadataClient;
  sessionId?: string;
  /** Stops the Elasticsearch work when the request is cancelled, for example a replaced preview. */
  abortSignal?: AbortSignal;
}

interface EditsTelemetry {
  /** Adds details known so far to every later report. */
  setContext: (details: Partial<DataStreamEditsSubmittedPayload>) => void;
  hasReported: () => boolean;
  /** Reports one save. Previews are never reported. */
  report: (
    outcome: DataStreamEditsOutcome,
    details?: Partial<DataStreamEditsSubmittedPayload>
  ) => void;
}

/** A data stream whose edits are allowed, with what's saved for it. */
interface LoadedDataStream {
  attributes: DataStreamAttributes;
  version: string;
  savedPipeline: Pipeline;
  savedFieldMapping: FieldMappingEntry[];
  savedOverrides: FieldTypeOverride[];
  isApproved: boolean;
  approvedFieldTypes: ApprovedFieldType[];
}

/** The edited pipeline without generated processors, and its simulation. */
interface CheckedPipeline {
  basePipeline: Pipeline;
  baseResponse: estypes.IngestSimulateResponse;
}

/** The field types the edits produce, and the pipeline that converts the values to them. */
interface BuiltFieldTypes {
  fieldMapping: FieldMappingEntry[];
  overrides: FieldTypeOverride[];
  finalPipeline: Pipeline;
  finalResponse: estypes.IngestSimulateResponse;
  approvedTypes: Map<string, string>;
  droppedFieldTypes: string[];
  /** Edits the pipeline now produces by itself. Removing them doesn't change the field's type. */
  redundantFieldTypes: string[];
}

/** The outcome to report for a save that was rejected with an error, if it counts. */
const getThrownEditsOutcome = (error: unknown): DataStreamEditsOutcome | undefined => {
  if (error instanceof Error && SavedObjectsErrorHelpers.isConflictError(error)) return 'conflict';
  if (error instanceof InvalidFieldTypeChangeError) return 'field_errors';
  if (error instanceof Error && error.message.startsWith('Invalid ingest pipeline')) {
    return 'pipeline_errors';
  }
  return undefined;
};

const getLastApprovedDataStreamIdsFromMetadata = (
  integration: IntegrationAttributes,
  dataStreams: DataStreamAttributes[]
): string[] | undefined => {
  const stamped = integration.metadata.last_approved_data_stream_ids;
  if (Array.isArray(stamped)) {
    return stamped.filter((id): id is string => typeof id === 'string' && id.length > 0);
  }

  // Integrations approved before these ids were stored treat every data stream as approved while
  // they stay approved. Once one is sent back, its data streams may include ones added since.
  if (integration.status !== TASK_STATUSES.approved) {
    return undefined;
  }
  return dataStreams.map((dataStream) => dataStream.data_stream_id);
};

/**
 * Integrations approved before the approved ids were stored only count as approved while their
 * status is approved. Returns their metadata with the ids stored, to use before leaving that status.
 */
const withStoredApprovedIds = (
  integration: IntegrationAttributes,
  dataStreams: DataStreamAttributes[]
): IntegrationAttributes['metadata'] => {
  if (Array.isArray(integration.metadata.last_approved_data_stream_ids)) {
    return integration.metadata;
  }
  const lastApprovedDataStreamIds = getLastApprovedDataStreamIdsFromMetadata(
    integration,
    dataStreams
  );
  return lastApprovedDataStreamIds
    ? { ...integration.metadata, last_approved_data_stream_ids: lastApprovedDataStreamIds }
    : integration.metadata;
};

/**
 * The job phase is only meaningful while a data stream is still being generated. For terminal
 * statuses (completed, failed, cancelled) the stored phase is stale, so we filter it out here in
 * code rather than mutating the saved object to clear it.
 */
function getInProgressPhase(jobInfo: DataStreamAttributes['job_info']): string | undefined {
  const isInProgress =
    jobInfo.status === TASK_STATUSES.pending || jobInfo.status === TASK_STATUSES.processing;
  return isInProgress ? jobInfo.phase : undefined;
}

interface ElasticsearchErrorDetails {
  reason?: string;
  caused_by?: ElasticsearchErrorDetails;
  root_cause?: ElasticsearchErrorDetails[];
}

interface ElasticsearchErrorLike {
  message?: string;
  body?: {
    error?: ElasticsearchErrorDetails;
  };
  meta?: {
    body?: {
      error?: ElasticsearchErrorDetails;
    };
  };
}

function getElasticsearchErrorReason(error: Error | ElasticsearchErrorLike): string {
  const errorLike = error as ElasticsearchErrorLike;
  const esError = errorLike.meta?.body?.error ?? errorLike.body?.error;
  const rootCauseReason = esError?.root_cause?.[0]?.reason;
  const causedByReason = esError?.caused_by?.reason;
  const directReason = esError?.reason;

  return rootCauseReason ?? causedByReason ?? directReason ?? errorLike.message ?? 'Unknown error';
}
import { DATA_STREAM_CREATION_TASK_TYPE } from './task_manager';
import { ErrorUtils } from '../errors/util';
import { InvalidFieldTypeChangeError } from '../errors';
import type { AutomaticImportPluginStartDependencies } from '../types';

function bumpMinorVersion(version: string): string {
  const parts = version.split('.').map(Number);
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  return `${major}.${minor + 1}.0`;
}

export class AutomaticImportService {
  private pluginStop$: Subject<void>;
  private samplesIndexService: AutomaticImportSamplesIndexService;
  private savedObjectService: AutomaticImportSavedObjectService | null = null;
  private loggerFactory: LoggerFactory;
  private savedObjectsServiceSetup: SavedObjectsServiceSetup;
  private taskManagerSetup: TaskManagerSetupContract;
  private taskManagerService: TaskManagerService;
  private analytics: AnalyticsServiceSetup;
  private logger: Logger;
  constructor(
    loggerFactory: LoggerFactory,
    savedObjectsServiceSetup: SavedObjectsServiceSetup,
    taskManagerSetup: TaskManagerSetupContract,
    core: CoreSetup<AutomaticImportPluginStartDependencies>,
    analytics: AnalyticsServiceSetup
  ) {
    this.pluginStop$ = new ReplaySubject(1);
    this.analytics = analytics;
    this.loggerFactory = loggerFactory;
    this.logger = loggerFactory.get('automaticImportService');
    this.savedObjectsServiceSetup = savedObjectsServiceSetup;
    this.samplesIndexService = new AutomaticImportSamplesIndexService(loggerFactory);

    this.savedObjectsServiceSetup.registerType(integrationSavedObjectType);
    this.savedObjectsServiceSetup.registerType(dataStreamSavedObjectType);

    this.taskManagerSetup = taskManagerSetup;
    this.taskManagerService = new TaskManagerService(
      loggerFactory,
      this.taskManagerSetup,
      core,
      analytics,
      this.samplesIndexService
    );
  }

  // Run initialize in the start phase of plugin
  public async initialize(
    savedObjectsClient: SavedObjectsClient,
    taskManagerStart: TaskManagerStartContract,
    internalEsClient: ElasticsearchClient
  ): Promise<void> {
    this.savedObjectService = new AutomaticImportSavedObjectService(
      this.loggerFactory,
      savedObjectsClient
    );
    this.taskManagerService.initialize(taskManagerStart, this.savedObjectService);
    this.samplesIndexService.initialize(internalEsClient);
  }

  public async createUpdateIntegration(params: CreateUpdateIntegrationParams): Promise<void> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const { authenticatedUser, integrationParams } = params;

    try {
      await this.savedObjectService.insertIntegration(integrationParams, authenticatedUser);
      this.logger.debug(`Integration ${integrationParams.integrationId} created successfully`);
    } catch (error) {
      if (ErrorUtils.isIntegrationAlreadyExistsError(error)) {
        this.logger.debug(
          `Integration ${integrationParams.integrationId} already exists, updating it`
        );
        const existing = await this.savedObjectService.getIntegration(
          integrationParams.integrationId
        );
        const currentVersion = existing.metadata?.version || '0.1.0';
        const wasApproved = existing.status === TASK_STATUSES.approved;
        const newVersion = wasApproved ? bumpMinorVersion(currentVersion) : currentVersion;

        const updateData: IntegrationAttributes = {
          ...existing,
          last_updated_by: authenticatedUser.username,
          last_updated_at: new Date().toISOString(),
          status: wasApproved ? TASK_STATUSES.completed : existing.status,
          ...(integrationParams.connectorId != null
            ? { connector_id: integrationParams.connectorId }
            : {}),
          metadata: {
            ...(wasApproved
              ? withStoredApprovedIds(
                  existing,
                  await this.savedObjectService.getAllDataStreams(integrationParams.integrationId)
                )
              : existing.metadata),
            version: newVersion,
            ...(integrationParams.title ? { title: integrationParams.title } : {}),
            ...(integrationParams.description
              ? { description: integrationParams.description }
              : {}),
            ...(integrationParams.logo ? { logo: integrationParams.logo } : {}),
          },
        };

        await this.savedObjectService.updateIntegration(updateData, newVersion);
        this.logger.debug(`Integration ${integrationParams.integrationId} updated successfully`);
      } else {
        throw error;
      }
    }
  }

  public async getIntegrationById(integrationId: string): Promise<IntegrationResponse> {
    if (!this.savedObjectService) {
      throw new Error('Saved Objects service not initialized.');
    }
    const integrationSO = await this.savedObjectService.getIntegration(integrationId);
    const dataStreamsSO: DataStreamAttributes[] =
      await this.savedObjectService.getAllDataStreams(integrationId);

    const dataStreamsResponses: DataStreamResponse[] = dataStreamsSO.map((dataStream) => {
      const phase = getInProgressPhase(dataStream.job_info);
      return {
        dataStreamId: dataStream.data_stream_id,
        title: dataStream.title,
        description: dataStream.description,
        inputTypes: dataStream.input_types.map((type) => ({ name: type })) as InputType[],
        status: dataStream.job_info.status as TaskStatus,
        ...(phase ? { phase } : {}),
      };
    });

    const integrationResponse: IntegrationResponse = {
      integrationId: integrationSO.integration_id,
      title: integrationSO.metadata.title,
      logo: integrationSO.metadata.logo,
      description: integrationSO.metadata.description,
      version: integrationSO.metadata.version,
      connectorId: integrationSO.connector_id,
      createdBy: integrationSO.created_by,
      createdByProfileUid: integrationSO.created_by_profile_uid,
      status: deriveIntegrationStatus(integrationSO, dataStreamsSO),
      dataStreams: dataStreamsResponses,
      categories: integrationSO.metadata.categories,
    };
    return integrationResponse;
  }

  public async getAllIntegrationNames(): Promise<IntegrationName[]> {
    if (!this.savedObjectService) {
      throw new Error('Saved Objects service not initialized.');
    }
    return this.savedObjectService.getAllIntegrationNames();
  }

  public async getAllIntegrations(): Promise<IntegrationResponse[]> {
    if (!this.savedObjectService) {
      throw new Error('Saved Objects service not initialized.');
    }
    const savedObjectService = this.savedObjectService;
    const integrations = await savedObjectService.getAllIntegrations();
    return Promise.all(
      integrations.map(async (integration) => {
        const dataStreams = await savedObjectService.getAllDataStreams(integration.integration_id);
        const dataStreamsResponses: DataStreamResponse[] = dataStreams.map((dataStream) => {
          const phase = getInProgressPhase(dataStream.job_info);
          return {
            dataStreamId: dataStream.data_stream_id,
            title: dataStream.title,
            description: dataStream.description,
            inputTypes: dataStream.input_types.map((type) => ({ name: type })) as InputType[],
            status: dataStream.job_info.status as TaskStatus,
            ...(phase ? { phase } : {}),
          };
        });
        return {
          integrationId: integration.integration_id,
          title: integration.metadata.title,
          logo: integration.metadata.logo,
          description: integration.metadata.description,
          version: integration.metadata.version,
          connectorId: integration.connector_id,
          createdBy: integration.created_by,
          createdByProfileUid: integration.created_by_profile_uid,
          status: deriveIntegrationStatus(integration, dataStreams),
          dataStreams: dataStreamsResponses,
        };
      })
    );
  }

  public async deleteIntegration(
    integrationId: string,
    options?: SavedObjectsDeleteOptions
  ): Promise<{
    success: boolean;
    dataStreamsDeleted: number;
    errors: Array<{ id: string; error: string }>;
  }> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');

    const dataStreams = await this.savedObjectService.getAllDataStreams(integrationId);

    for (const ds of dataStreams) {
      try {
        await this.taskManagerService.removeDataStreamCreationTask({
          integrationId,
          dataStreamId: ds.data_stream_id,
        });
      } catch (error) {
        this.logger.error(
          `Failed to remove task for data stream ${ds.data_stream_id} during integration delete: ${error}`
        );
      }

      try {
        await this.samplesIndexService.deleteSamplesForDataStream(integrationId, ds.data_stream_id);
      } catch (error) {
        this.logger.error(
          `Failed to delete samples for data stream ${ds.data_stream_id} during integration delete: ${error}`
        );
      }
    }

    return this.savedObjectService.deleteIntegration(integrationId, options);
  }

  public async approveIntegration(params: ApproveIntegrationParams): Promise<void> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const { integrationId, authenticatedUser, version, categories } = params;

    // The approval write is checked against this version, so an integration change saved while
    // approving causes a conflict instead of being overwritten.
    const { attributes: existing, version: integrationVersion } =
      await this.savedObjectService.getIntegrationSavedObject(integrationId);

    const dataStreams = await this.savedObjectService.getAllDataStreams(integrationId);
    if (dataStreams.length === 0) {
      throw new Error(`Cannot approve integration ${integrationId} with no data streams`);
    }
    const hasIncompleteDataStreams = dataStreams.some(
      (dataStream) => dataStream.job_info?.status !== TASK_STATUSES.completed
    );
    if (hasIncompleteDataStreams) {
      throw new Error(
        `Cannot approve integration ${integrationId} until all data streams are completed`
      );
    }

    const title = existing.metadata?.title ?? integrationId;
    const changelogEntry = this.createChangelogEntry(version, title, existing.changelog);
    const lastApprovedDataStreamIds = dataStreams
      .map((dataStream) => dataStream.data_stream_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

    const updateData: IntegrationAttributes = {
      ...existing,
      last_updated_by: authenticatedUser.username,
      last_updated_at: new Date().toISOString(),
      status: TASK_STATUSES.approved,
      metadata: {
        ...existing.metadata,
        categories,
        last_approved_data_stream_ids: lastApprovedDataStreamIds,
      },
      changelog: [changelogEntry, ...(existing.changelog ?? [])],
    };

    // Stamp the data streams first, so a failed or conflicting stamp leaves the integration
    // unapproved. Each stamp is checked against the version it was read at, so an edit saved in
    // between causes a conflict instead of approving stale field types.
    const stampedVersions = new Map<string, string | undefined>();
    for (const { data_stream_id: dataStreamId } of dataStreams) {
      const { attributes, version: dataStreamVersion } =
        await this.savedObjectService.getDataStream(dataStreamId, integrationId);
      assert(dataStreamVersion, `Data stream ${dataStreamId} is missing its saved object version.`);
      // Reanalysis may have started since the list above was read.
      if (attributes.job_info?.status !== TASK_STATUSES.completed) {
        throw new Error(
          `Cannot approve integration ${integrationId} until all data streams are completed`
        );
      }
      const stampedVersion = await this.savedObjectService.updateDataStreamApprovedFieldTypes(
        dataStreamId,
        integrationId,
        mergeApprovedFieldTypes(
          attributes.approved_field_types ?? [],
          attributes.result?.field_mapping ?? []
        ),
        dataStreamVersion
      );
      stampedVersions.set(dataStreamId, stampedVersion);
    }
    // An edit opened after a stamp still saw the integration as unapproved. Check that nothing
    // changed before approving, so the approval matches the stamped field types.
    for (const [dataStreamId, stampedVersion] of stampedVersions) {
      const { version: currentVersion } = await this.savedObjectService.getDataStream(
        dataStreamId,
        integrationId
      );
      if (stampedVersion !== undefined && currentVersion !== stampedVersion) {
        throw SavedObjectsErrorHelpers.createConflictError(
          DATA_STREAM_SAVED_OBJECT_TYPE,
          dataStreamId
        );
      }
    }
    await this.savedObjectService.updateIntegration(updateData, version, {
      version: integrationVersion,
    });
  }

  public async buildIntegrationPackage(
    integrationId: string,
    fieldsMetadataClient: IFieldsMetadataClient
  ): Promise<BuildIntegrationPackageResult> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const integration = await this.savedObjectService.getIntegration(integrationId);
    const dataStreams = await this.savedObjectService.getAllDataStreams(integrationId);
    return buildIntegrationPackage(integration, dataStreams, fieldsMetadataClient);
  }

  public async createDataStream(
    params: CreateDataStreamParams,
    request: KibanaRequest
  ): Promise<void> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const { authenticatedUser, dataStreamParams, connectorId, langSmithOptions, integrationName } =
      params;

    // Schedule the data stream creation background task
    const dataStreamTaskParams: DataStreamTaskParams = {
      integrationId: dataStreamParams.integrationId,
      dataStreamId: dataStreamParams.dataStreamId,
      connectorId,
      integrationName,
      dataStreamName: dataStreamParams.title,
      ...(langSmithOptions ? { langSmithOptions } : {}),
    };
    const { taskId } = await this.taskManagerService.scheduleDataStreamCreationTask(
      dataStreamTaskParams,
      request
    );

    // Insert the data stream in saved object
    await this.savedObjectService.insertDataStream(
      {
        ...dataStreamParams,
        jobInfo: {
          jobId: taskId,
          status: TASK_STATUSES.pending,
          jobType: DATA_STREAM_CREATION_TASK_TYPE,
        },
      },
      authenticatedUser
    );
  }

  public async getDataStream(
    dataStreamId: string,
    integrationId: string
  ): Promise<SavedObject<DataStreamAttributes>> {
    if (!this.savedObjectService) {
      throw new Error('Saved Objects service not initialized.');
    }
    return this.savedObjectService.getDataStream(dataStreamId, integrationId);
  }

  public async getAllDataStreams(integrationId: string): Promise<DataStreamAttributes[]> {
    if (!this.savedObjectService) {
      throw new Error('Saved Objects service not initialized.');
    }
    const dataStreams = await this.savedObjectService.getAllDataStreams(integrationId);
    return dataStreams.map((dataStream) => ({
      data_stream_id: dataStream.data_stream_id,
      integration_id: integrationId,
      created_by: dataStream.created_by,
      title: dataStream.title,
      description: dataStream.description,
      input_types: dataStream.input_types,
      status: dataStream.job_info.status,
      job_info: dataStream.job_info,
      metadata: dataStream.metadata,
    }));
  }

  public async findAllDataStreamsByIntegrationId(
    integrationId: string
  ): Promise<SavedObjectsFindResponse<DataStreamAttributes>> {
    if (!this.savedObjectService) {
      throw new Error('Saved Objects service not initialized.');
    }
    return this.savedObjectService.findAllDataStreamsByIntegrationId(integrationId);
  }

  public async deleteDataStream(
    integrationId: string,
    dataStreamId: string,
    options?: SavedObjectsDeleteOptions
  ): Promise<void> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    // Mark the data stream as deleting first so we can track if deletion is in progress
    await this.savedObjectService.updateDataStreamStatus(
      dataStreamId,
      integrationId,
      TASK_STATUSES.deleting
    );

    try {
      await this.taskManagerService.removeDataStreamCreationTask({
        integrationId,
        dataStreamId,
      });
    } catch (error) {
      this.logger.error(`Failed to remove task for data stream ${dataStreamId}: ${error}`);
    }

    try {
      await this.samplesIndexService.deleteSamplesForDataStream(integrationId, dataStreamId);
    } catch (error) {
      this.logger.error(`Failed to delete samples for data stream ${dataStreamId}: ${error}`);
    }

    await this.savedObjectService.deleteDataStream(dataStreamId, integrationId, options);

    const integration = await this.savedObjectService.getIntegration(integrationId);
    if (integration.metadata?.last_approved_data_stream_ids?.includes(dataStreamId)) {
      // From a fresh read, so concurrent deletes don't restore each other's ids.
      await this.savedObjectService.updateIntegrationAttributes(integrationId, (current) => {
        const approvedIds = current.metadata?.last_approved_data_stream_ids;
        if (!approvedIds?.includes(dataStreamId)) return undefined;
        return {
          ...current,
          metadata: {
            ...current.metadata,
            last_approved_data_stream_ids: approvedIds.filter((id) => id !== dataStreamId),
          },
        };
      });
    }

    await this.resetApprovedStatus(integrationId);
  }

  public async reanalyzeDataStream(
    params: {
      integrationId: string;
      dataStreamId: string;
      connectorId: string;
      langSmithOptions?: { projectName: string; apiKey: string };
    },
    request: KibanaRequest
  ): Promise<void> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const { integrationId, dataStreamId, connectorId, langSmithOptions } = params;

    // Fetch names for telemetry and existing logic
    const integration = await this.savedObjectService.getIntegration(integrationId);
    const dataStream = await this.savedObjectService.getDataStream(dataStreamId, integrationId);
    const integrationName = integration.metadata.title;
    const dataStreamName = dataStream.attributes.title;

    // Ensure the task is no longer running (useful for API scripts)
    await this.taskManagerService.removeDataStreamCreationTask({
      integrationId,
      dataStreamId,
    });

    const { taskId } = await this.taskManagerService.scheduleDataStreamCreationTask(
      {
        integrationId,
        dataStreamId,
        connectorId,
        integrationName,
        dataStreamName,
        langSmithOptions,
      },
      request
    );

    await this.savedObjectService.resetDataStreamForReanalysis({
      integrationId,
      dataStreamId,
      newTaskId: taskId,
      jobType: DATA_STREAM_CREATION_TASK_TYPE,
    });

    // Reanalysis starts the data stream over, so it leaves the last approved version. The change is
    // applied to a fresh read, so concurrent reanalyses don't undo each other's removals.
    const dataStreams = await this.savedObjectService.getAllDataStreams(integrationId);
    await this.savedObjectService.updateIntegrationAttributes(integrationId, (current) => {
      const lastApprovedDataStreamIds = getLastApprovedDataStreamIdsFromMetadata(
        current,
        dataStreams
      );
      const leavesApprovedVersion = lastApprovedDataStreamIds?.includes(dataStreamId) ?? false;
      const isApproved = current.status === TASK_STATUSES.approved;
      if (!isApproved && !leavesApprovedVersion) return undefined;

      const currentVersion = current.metadata?.version || '0.1.0';
      return {
        ...current,
        last_updated_at: new Date().toISOString(),
        status: isApproved ? TASK_STATUSES.completed : current.status,
        metadata: {
          ...current.metadata,
          version: isApproved ? bumpMinorVersion(currentVersion) : currentVersion,
          ...(leavesApprovedVersion && lastApprovedDataStreamIds
            ? {
                last_approved_data_stream_ids: lastApprovedDataStreamIds.filter(
                  (id) => id !== dataStreamId
                ),
              }
            : {}),
        },
      };
    });

    this.logger.debug(`Data stream ${dataStreamId} scheduled for reanalysis with task ${taskId}`);
  }

  public async addSamplesToDataStream(
    params: SamplesToDataStreamParams
  ): Promise<ReturnType<typeof this.samplesIndexService.addSamplesToDataStream>> {
    return this.samplesIndexService.addSamplesToDataStream(params);
  }

  public async getDataStreamResults(
    integrationId: string,
    dataStreamId: string
  ): Promise<DataStreamResults> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const dataStreamSO = await this.savedObjectService.getDataStream(dataStreamId, integrationId);
    assert(
      dataStreamSO.version,
      `Data stream ${dataStreamId} is missing its saved object version.`
    );
    const status = dataStreamSO.attributes.job_info?.status;

    if (status === TASK_STATUSES.failed) {
      throw new Error(`Data stream ${dataStreamId} failed and has no results`);
    }
    if (status !== TASK_STATUSES.completed) {
      throw new Error(`Data stream ${dataStreamId} has not completed yet`);
    }

    this.logger.debug(
      `Data stream ${dataStreamId} results: ${JSON.stringify(dataStreamSO.attributes.result)}`
    );

    const ingestPipelineObj = dataStreamSO.attributes.result?.ingest_pipeline ?? {};
    const results = (dataStreamSO.attributes.result?.pipeline_docs ?? [])
      .map((doc) => unwrapPipelineDoc(doc))
      .filter((doc): doc is Record<string, unknown> => doc !== undefined);
    const fieldMapping = dataStreamSO.attributes.result?.field_mapping ?? [];

    if (!ingestPipelineObj) {
      throw new Error(`Data stream ${dataStreamId} has no ingest pipeline results`);
    }

    const { isApproved, approvedFieldTypes } = await this.getApproval(
      integrationId,
      dataStreamSO.attributes
    );
    return {
      ingest_pipeline: ingestPipelineObj,
      results,
      field_mapping: fieldMapping,
      field_type_overrides: toSupportedOverrides(
        dataStreamSO.attributes.field_type_overrides ?? []
      ),
      approved_field_types: approvedFieldTypes,
      data_stream_approved: isApproved,
      version: dataStreamSO.version,
    };
  }

  /**
   * Applies pipeline and field type edits together. Generated convert processors are rebuilt from
   * the field types, and the edits are saved only when every edited field converts and indexes
   * cleanly and no more samples fail than with the saved pipeline. After approval, field types
   * can't be edited, fields from the approved version keep their type, and a save that stops
   * producing any of them needs `acknowledgeBreakingChanges`.
   */
  public async applyDataStreamEdits(
    params: ApplyDataStreamEditsParams
  ): Promise<ApplyDataStreamEditsResponse> {
    const telemetry = this.createEditsTelemetry(params);
    try {
      return await this.runDataStreamEdits(params, telemetry);
    } catch (error) {
      // Saves rejected with an error still count, unless they were already reported.
      const outcome = getThrownEditsOutcome(error);
      if (outcome && !telemetry.hasReported()) telemetry.report(outcome);
      throw error;
    }
  }

  private createEditsTelemetry({
    integrationId,
    dataStreamId,
    dryRun,
    acknowledgeBreakingChanges = false,
    sessionId = 'unknown',
  }: ApplyDataStreamEditsParams): EditsTelemetry {
    let reported = false;
    let context: Partial<DataStreamEditsSubmittedPayload> = {};
    return {
      setContext: (details) => {
        context = { ...context, ...details };
      },
      hasReported: () => reported,
      report: (outcome, details = {}) => {
        if (dryRun) return;
        reported = true;
        this.reportEditsSubmitted({
          sessionId,
          integrationId,
          dataStreamId,
          outcome,
          dataStreamApproved: false,
          pipelineChanged: false,
          fieldTypeChangeCount: 0,
          typeChanges: [],
          fieldTypeOverrideCount: 0,
          removedApprovedFieldCount: 0,
          breakingChangesAcknowledged: acknowledgeBreakingChanges,
          approvalReset: false,
          fieldErrorIssues: [],
          ...context,
          ...details,
        });
      },
    };
  }

  /**
   * Runs the edits in four steps, each of which can stop with a failure: load the data stream and
   * check the edit is allowed, check the pipeline doesn't fail on more samples, work out the field
   * types, then preview or save.
   */
  private async runDataStreamEdits(
    params: ApplyDataStreamEditsParams,
    telemetry: EditsTelemetry
  ): Promise<ApplyDataStreamEditsResponse> {
    const { report } = telemetry;
    const pipeline = parseIngestPipeline(params.ingestPipeline);
    const loaded = await this.loadEditableDataStream(params, pipeline, telemetry);
    const fail = (response: DataStreamEditsFailure): DataStreamEditsFailure => {
      const issues = response.field_errors.map(({ issue }) => issue ?? 'unknown');
      report(response.pipeline_errors ? 'pipeline_errors' : 'field_errors', {
        fieldErrorIssues: [...new Set(issues)].slice(0, MAX_TELEMETRY_FIELD_ERROR_ISSUES),
      });
      return response;
    };

    const samples = await this.getSamplesOrThrow(params.integrationId, params.dataStreamId);
    const checked = await this.checkPipelineRegressions(params, pipeline, samples, loaded);
    if ('pipelineErrors' in checked) {
      return fail({ status: 'failure', field_errors: [], pipeline_errors: checked.pipelineErrors });
    }
    const built = await this.buildEditedFieldTypes(params, pipeline, samples, loaded, checked);
    if ('fieldErrors' in built) {
      return fail({ status: 'failure', field_errors: built.fieldErrors });
    }
    return this.finishDataStreamEdits(params, loaded, built, telemetry);
  }

  /**
   * Reads the data stream and checks the edit is allowed. The telemetry context is set first, so
   * rejections are reported with it. The version is checked before the status, so a draft opened
   * before reanalysis gets a conflict and reloads.
   */
  private async loadEditableDataStream(
    { integrationId, dataStreamId, changes, version }: ApplyDataStreamEditsParams,
    pipeline: Pipeline,
    { setContext }: EditsTelemetry
  ): Promise<LoadedDataStream> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const dataStreamSO = await this.savedObjectService.getDataStream(dataStreamId, integrationId);
    assert(
      dataStreamSO.version,
      `Data stream ${dataStreamId} is missing its saved object version.`
    );
    const { isApproved, approvedFieldTypes } = await this.getApproval(
      integrationId,
      dataStreamSO.attributes
    );
    const savedResult = dataStreamSO.attributes.result;
    const savedTypes = new Map(
      (savedResult?.field_mapping ?? []).map(({ name, type }) => [name, type])
    );
    // Requested types aren't validated yet, so only known types are reported, never request text.
    const toReportedType = (type: string | undefined): string =>
      type !== undefined && isSupportedFieldType(type) ? type : 'other';
    const attemptedTypeChanges = changes
      .filter(({ name, type }) => savedTypes.get(name) !== type)
      .map(({ name, type }) => `${toReportedType(savedTypes.get(name))}:${toReportedType(type)}`);
    setContext({
      dataStreamApproved: isApproved,
      pipelineChanged:
        savedResult?.ingest_pipeline !== undefined &&
        !isEqual(
          stripFieldTypeProcessors(pipeline),
          stripFieldTypeProcessors(savedResult.ingest_pipeline as Pipeline)
        ),
      fieldTypeOverrideCount: (dataStreamSO.attributes.field_type_overrides ?? []).length,
      fieldTypeChangeCount: attemptedTypeChanges.length,
      typeChanges: attemptedTypeChanges.slice(0, MAX_TELEMETRY_TYPE_CHANGES),
    });

    // Previews and saves without changes never reach the versioned write, so check here too.
    if (version !== dataStreamSO.version) {
      throw SavedObjectsErrorHelpers.createConflictError(
        DATA_STREAM_SAVED_OBJECT_TYPE,
        dataStreamId
      );
    }
    const { job_info: jobInfo, result } = dataStreamSO.attributes;
    if (jobInfo?.status !== TASK_STATUSES.completed || !result?.ingest_pipeline) {
      throw new Error(`Data stream ${dataStreamId} has not completed yet`);
    }
    if (isApproved && changes.length > 0) {
      throw new InvalidFieldTypeChangeError(
        `Field types of data stream ${dataStreamId} can't be edited after it is approved`
      );
    }
    return {
      attributes: dataStreamSO.attributes,
      version: dataStreamSO.version,
      savedPipeline: result.ingest_pipeline as Pipeline,
      savedFieldMapping: result.field_mapping ?? [],
      savedOverrides: dataStreamSO.attributes.field_type_overrides ?? [],
      isApproved,
      approvedFieldTypes,
    };
  }

  /** Simulates the pipeline without generated processors and compares it with the saved one. */
  private async checkPipelineRegressions(
    { esClient, abortSignal }: ApplyDataStreamEditsParams,
    pipeline: Pipeline,
    samples: string[],
    { savedPipeline }: LoadedDataStream
  ): Promise<CheckedPipeline | { pipelineErrors: PipelineErrors }> {
    const basePipeline = stripFieldTypeProcessors(pipeline);
    const baseResponse = await this.simulatePipeline(esClient, basePipeline, samples, abortSignal);
    const pipelineErrors = await this.getPipelineRegressions({
      esClient,
      abortSignal,
      samples,
      basePipeline,
      baseResponse,
      savedPipeline,
    });
    if (pipelineErrors) return { pipelineErrors };
    return { basePipeline, baseResponse };
  }

  /**
   * Works out the field types from the pipeline's output, the saved edits, the requested changes,
   * and the generated processors in the pipeline, then checks that the values convert and index.
   */
  private async buildEditedFieldTypes(
    {
      changes,
      esClient,
      fieldsMetadataClient,
      abortSignal,
      dataStreamId,
    }: ApplyDataStreamEditsParams,
    pipeline: Pipeline,
    samples: string[],
    {
      attributes,
      savedFieldMapping,
      savedOverrides,
      isApproved,
      approvedFieldTypes,
      savedPipeline,
    }: LoadedDataStream,
    { basePipeline, baseResponse }: CheckedPipeline
  ): Promise<BuiltFieldTypes | { fieldErrors: FieldTypeError[] }> {
    const baseDocuments = getSimulatedDocuments(baseResponse);
    const basePipelineDocs = compactDocuments(baseDocuments);
    // Fields keep their analyzed type when the values still fit it. Overridden fields start from
    // the type they had before the edit.
    const savedOriginalTypes = new Map(
      savedOverrides.map(({ name, original_type: originalType }) => [name, originalType])
    );
    const analyzedTypes = savedFieldMapping.map(({ name, type }) => ({
      name,
      type: savedOriginalTypes.get(name) ?? type,
    }));
    const baseFieldMapping = await generateFieldMappings(
      basePipelineDocs,
      fieldsMetadataClient,
      analyzedTypes
    );

    const {
      overrides: storedOverrides,
      dropped,
      redundant,
    } = refreshFieldTypeOverrides(baseFieldMapping, attributes.field_type_overrides ?? []);
    // Explicit changes win. Generated processors are read back for fields not in `changes`, so a
    // deleted, retyped, or hand-added processor updates the field type. A redundant edit's processor
    // is skipped only while it's unchanged, so retyping it still counts.
    const changedFields = new Set(changes.map(({ name }) => name));
    const savedOverridesByName = new Map(
      savedOverrides.map((override) => [override.name, override])
    );
    const generatedConvertTypes = getGeneratedConvertTypes(pipeline);
    const unchangedRedundant = redundant.filter((name) => {
      const override = savedOverridesByName.get(name);
      return (
        override !== undefined &&
        generatedConvertTypes.get(name) === getConvertType(override.original_type, override.type)
      );
    });
    const readBack = readBackFieldTypeProcessors(
      pipeline,
      storedOverrides.filter(({ name }) => !changedFields.has(name)),
      {
        fieldMapping: baseFieldMapping,
        skipFields: new Set([...changedFields, ...dropped, ...unchangedRedundant]),
      }
    );
    const approvedTypes = new Map(approvedFieldTypes.map(({ name, type }) => [name, type]));
    // After approval, a hand-added processor can't give a field added since then a new type.
    const lockedReadBackErrors = isApproved
      ? readBack.changes
          .filter(({ name }) => !approvedTypes.has(name))
          .map(({ name }) => ({ name, issue: 'unsupported_generated_processor' }))
      : [];
    const readBackErrors = [...readBack.errors, ...lockedReadBackErrors];
    if (readBackErrors.length > 0) return { fieldErrors: readBackErrors };

    const knownFields = new Set(baseFieldMapping.map(({ name }) => name));
    const knownChanges = changes.filter(({ name }) => knownFields.has(name));
    const approvedChangeErrors = collectApprovedChangeErrors(
      [...readBack.changes, ...knownChanges],
      approvedTypes
    );
    if (approvedChangeErrors.length > 0) return { fieldErrors: approvedChangeErrors };

    const draft = mergeFieldTypeChanges(baseFieldMapping, storedOverrides, readBack.changes);
    const edited = mergeFieldTypeChanges(baseFieldMapping, draft.overrides, knownChanges);
    const { fieldMapping: overriddenMapping, overrides } = applyFieldTypeOverrides(
      baseFieldMapping,
      edited.overrides,
      [...draft.reverted, ...edited.reverted]
    );
    // Only run the saved pipeline when an approved field has values its type can't store.
    const strictPinned = pinApprovedFieldTypes(overriddenMapping, approvedTypes, baseDocuments);
    const pinned = strictPinned.errors.some(({ issue }) => issue !== 'approved_field_locked')
      ? pinApprovedFieldTypes(
          overriddenMapping,
          approvedTypes,
          baseDocuments,
          await this.getSavedBaseDocuments({
            esClient,
            abortSignal,
            samples,
            basePipeline,
            baseDocuments,
            savedPipeline,
          })
        )
      : strictPinned;
    const ruleErrors = [...collectRuleErrors(edited.overrides, baseDocuments), ...pinned.errors];
    if (ruleErrors.length > 0) return { fieldErrors: ruleErrors };

    const finalPipeline = syncFieldTypeProcessors(pipeline, overrides, basePipelineDocs);
    const finalResponse = isEqual(finalPipeline, basePipeline)
      ? baseResponse
      : await this.simulatePipeline(esClient, finalPipeline, samples, abortSignal);
    const failingTags = await this.getGeneratedProcessorFailures({
      esClient,
      abortSignal,
      samples,
      baseResponse,
      finalResponse,
      finalPipeline,
    });
    const conversionErrors = collectConversionErrors({
      overrides,
      baseDocuments,
      finalResponse,
      finalPipeline,
      failingTags,
    });
    if (conversionErrors.length > 0) return { fieldErrors: conversionErrors };

    await this.assertValidFieldMappings(esClient, pinned.fieldMapping, dataStreamId, abortSignal);
    return {
      fieldMapping: pinned.fieldMapping,
      overrides,
      finalPipeline,
      finalResponse,
      approvedTypes,
      redundantFieldTypes: redundant,
      droppedFieldTypes: [
        ...new Set([
          ...dropped,
          ...changes.filter(({ name }) => !knownFields.has(name)).map(({ name }) => name),
        ]),
      ],
    };
  }

  /**
   * Returns a preview, or saves. A save that changes nothing writes nothing, and one that stops
   * producing approved fields needs `acknowledgeBreakingChanges`.
   */
  private async finishDataStreamEdits(
    {
      integrationId,
      dataStreamId,
      version,
      dryRun,
      acknowledgeBreakingChanges = false,
    }: ApplyDataStreamEditsParams,
    {
      attributes,
      version: currentVersion,
      savedPipeline,
      savedFieldMapping,
      savedOverrides,
      isApproved,
      approvedFieldTypes,
    }: LoadedDataStream,
    {
      fieldMapping,
      overrides,
      finalPipeline,
      finalResponse,
      approvedTypes,
      droppedFieldTypes,
      redundantFieldTypes,
    }: BuiltFieldTypes,
    { report }: EditsTelemetry
  ): Promise<ApplyDataStreamEditsResponse> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const pipelineDocs = compactDocuments(getSimulatedDocuments(finalResponse)).slice(
      0,
      MAX_PERSISTED_PREVIEW_DOCUMENTS
    );
    const removedApprovedFields = findRemovedApprovedFields(
      savedFieldMapping,
      fieldMapping,
      approvedTypes
    );

    if (dryRun) {
      return {
        status: 'preview',
        ingest_pipeline: finalPipeline as unknown as Record<string, unknown>,
        results: pipelineDocs,
        field_mapping: fieldMapping,
        field_type_overrides: toSupportedOverrides(overrides),
        approved_field_types: approvedFieldTypes,
        data_stream_approved: isApproved,
        dropped_field_types: droppedFieldTypes,
        removed_approved_fields: removedApprovedFields,
        version: currentVersion,
      };
    }
    // Saving nothing would still send an approved integration back for approval. The regenerated
    // mapping isn't compared: it can differ from the stored one (field order, or fields from
    // documents analysis left out) without any edit.
    if (isEqual(finalPipeline, savedPipeline) && isEqual(overrides, savedOverrides)) {
      report('saved', { fieldTypeChangeCount: 0, typeChanges: [] });
      return {
        status: 'saved',
        ...(await this.getDataStreamResults(integrationId, dataStreamId)),
        dropped_field_types: droppedFieldTypes,
        removed_approved_fields: removedApprovedFields,
      };
    }
    // Dropped and redundant edits aren't type changes: the field keeps its type.
    const typeChanges = describeTypeChanges(savedOverrides, overrides, [
      ...droppedFieldTypes,
      ...redundantFieldTypes,
    ]);
    const saveDetails = {
      fieldTypeChangeCount: typeChanges.length,
      typeChanges: typeChanges.slice(0, MAX_TELEMETRY_TYPE_CHANGES),
      fieldTypeOverrideCount: overrides.length,
      removedApprovedFieldCount: removedApprovedFields.length,
    };
    if (removedApprovedFields.length > 0 && !acknowledgeBreakingChanges) {
      report('breaking_changes_unacknowledged', saveDetails);
      return {
        status: 'failure',
        field_errors: [],
        removed_approved_fields: removedApprovedFields,
      };
    }

    try {
      await this.savedObjectService.updateDataStreamSavedObjectAttributes({
        integrationId,
        dataStreamId,
        expectedVersion: version,
        ingestPipeline: finalPipeline,
        pipelineDocs,
        fieldMapping,
        fieldTypeOverrides: overrides,
        // Only approval and reanalysis change the stored approved types, so an edit racing an
        // approval can't clear its stamp.
        approvedFieldTypes: isApproved
          ? approvedFieldTypes
          : (attributes.approved_field_types ?? []),
        status: TASK_STATUSES.completed,
      });
    } catch (error) {
      if (SavedObjectsErrorHelpers.isConflictError(error)) report('conflict', saveDetails);
      throw error;
    }

    const approvalReset = await this.resetApprovedStatus(integrationId);
    report('saved', { ...saveDetails, approvalReset });

    return {
      status: 'saved',
      ...(await this.getDataStreamResults(integrationId, dataStreamId)),
      dropped_field_types: droppedFieldTypes,
      removed_approved_fields: removedApprovedFields,
    };
  }

  /**
   * Returns the failing sample groups when the edited pipeline (without generated processors) fails
   * on more samples than the saved one.
   */
  private async getPipelineRegressions({
    esClient,
    abortSignal,
    samples,
    basePipeline,
    baseResponse,
    savedPipeline,
  }: {
    esClient: ElasticsearchClient;
    abortSignal?: AbortSignal;
    samples: string[];
    basePipeline: Pipeline;
    baseResponse: estypes.IngestSimulateResponse;
    savedPipeline: Pipeline;
  }): Promise<PipelineErrors | undefined> {
    const failedSamples = getPipelineFailures(baseResponse, samples);
    if (failedSamples.length === 0) return undefined;

    const savedBasePipeline = stripFieldTypeProcessors(savedPipeline);
    let baselineFailedSamples = failedSamples.length;
    if (!isEqual(savedBasePipeline, basePipeline)) {
      try {
        const savedResponse = await this.simulatePipeline(
          esClient,
          savedBasePipeline,
          samples,
          abortSignal
        );
        baselineFailedSamples = getPipelineFailures(savedResponse, samples).length;
      } catch (error) {
        this.logger.debug(`Saved ingest pipeline could not be simulated: ${error}`);
        baselineFailedSamples = samples.length;
      }
    }
    if (failedSamples.length <= baselineFailedSamples) return undefined;

    const groups = groupErrors(failedSamples, MAX_PIPELINE_ERROR_GROUPS);
    const processorTags = await this.getFailingProcessorTags(
      esClient,
      basePipeline,
      groups.map(
        ({ error }) => failedSamples.find((failed) => failed.error === error)?.sample ?? ''
      ),
      abortSignal
    );
    return {
      failed_samples: failedSamples.length,
      baseline_failed_samples: baselineFailedSamples,
      error_groups: groups.map(({ error, count, exampleSample }, index) => {
        const processorTag = processorTags[index];
        return {
          error,
          count,
          example_sample: exampleSample,
          ...(processorTag ? { processor_tag: processorTag } : {}),
        };
      }),
    };
  }

  /**
   * Finds the samples that fail only once the generated processors are added, whatever the
   * pipeline's `on_failure` does with the error. Returns the failing processor tag of each, by
   * sample index.
   */
  private async getGeneratedProcessorFailures({
    esClient,
    abortSignal,
    samples,
    baseResponse,
    finalResponse,
    finalPipeline,
  }: {
    esClient: ElasticsearchClient;
    abortSignal?: AbortSignal;
    samples: string[];
    baseResponse: estypes.IngestSimulateResponse;
    finalResponse: estypes.IngestSimulateResponse;
    finalPipeline: Pipeline;
  }): Promise<Map<number, string | undefined>> {
    if (finalResponse === baseResponse) return new Map();
    // Unlike the other checks, any new `error` field counts: only the generated processors differ
    // between the two simulations, so a new one can only come from them. Documents a handler only
    // marked with `event.kind: pipeline_error` count too.
    const getFailedIndexes = (response: estypes.IngestSimulateResponse): Set<number> =>
      new Set([
        ...processSimulationResults(response, samples).failedSamples.flatMap(({ sampleIndex }) =>
          sampleIndex === undefined ? [] : [sampleIndex]
        ),
        ...response.docs.flatMap((doc, index) =>
          getHandledFailureText(doc?.doc?._source) === undefined ? [] : [index]
        ),
      ]);
    const baseFailedIndexes = getFailedIndexes(baseResponse);
    const failedIndexes = [...getFailedIndexes(finalResponse)].filter(
      (index) => !baseFailedIndexes.has(index)
    );
    if (failedIndexes.length === 0) return new Map();

    const lookedUpIndexes = failedIndexes.slice(0, MAX_SAMPLES_FOR_FAILING_TAGS);
    const tags = await this.getFailingProcessorTags(
      esClient,
      finalPipeline,
      lookedUpIndexes.map((index) => samples[index]),
      abortSignal
    );
    // An undefined tag means the failing processor is unknown, so the value check decides.
    return new Map(failedIndexes.map((index, position) => [index, tags[position]]));
  }

  /**
   * Returns the tag of the first processor that fails on each sample, when it has one. Large
   * pipelines are skipped and return no tags.
   */
  private async getFailingProcessorTags(
    esClient: ElasticsearchClient,
    pipeline: Pipeline,
    samples: string[],
    abortSignal?: AbortSignal
  ): Promise<Array<string | undefined>> {
    if (pipeline.processors.length > MAX_PROCESSORS_FOR_FAILING_TAGS) {
      return samples.map(() => undefined);
    }
    try {
      const response = await esClient.ingest.simulate(
        {
          pipeline: pipeline as unknown as estypes.IngestPipeline,
          docs: samples.map((sample) => ({ _source: { message: sample } })),
          verbose: true,
        },
        { signal: abortSignal }
      );
      return response.docs.map(
        (doc) => doc.processor_results?.find(({ status }) => status === 'error')?.tag
      );
    } catch (error) {
      this.logger.debug(`Failing processors could not be found: ${error}`);
      return samples.map(() => undefined);
    }
  }

  /**
   * Returns whether the data stream is in the last approved version, and the field types its
   * approved versions shipped. Data streams approved before these were stored fall back to their
   * current field types.
   */
  private async getApproval(
    integrationId: string,
    dataStream: DataStreamAttributes
  ): Promise<{ isApproved: boolean; approvedFieldTypes: ApprovedFieldType[] }> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const integration = await this.savedObjectService.getIntegration(integrationId);
    // Without stored ids, every data stream of an approved integration counts as approved, so this
    // data stream's answer doesn't need the others.
    const stamped = integration.metadata.last_approved_data_stream_ids;
    const isApproved = Array.isArray(stamped)
      ? stamped.includes(dataStream.data_stream_id)
      : integration.status === TASK_STATUSES.approved;
    if (!isApproved) return { isApproved, approvedFieldTypes: [] };
    return {
      isApproved,
      approvedFieldTypes:
        dataStream.approved_field_types ??
        toApprovedFieldTypes(dataStream.result?.field_mapping ?? []),
    };
  }

  private async getSamplesOrThrow(integrationId: string, dataStreamId: string): Promise<string[]> {
    const samples = await this.samplesIndexService.getSamplesForDataStream(
      integrationId,
      dataStreamId
    );
    if (samples.length === 0) {
      throw new Error(`No samples found for data stream ${dataStreamId}`);
    }
    return samples;
  }

  /**
   * The saved pipeline's output for the samples, without its generated processors, one entry per
   * sample. Returns none if the saved pipeline can't run, so no sample counts as already failing.
   */
  private async getSavedBaseDocuments({
    esClient,
    abortSignal,
    samples,
    basePipeline,
    baseDocuments,
    savedPipeline,
  }: {
    esClient: ElasticsearchClient;
    abortSignal?: AbortSignal;
    samples: string[];
    basePipeline: Pipeline;
    baseDocuments: Array<Record<string, unknown> | undefined>;
    savedPipeline: Pipeline;
  }): Promise<Array<Record<string, unknown> | undefined>> {
    const savedBasePipeline = stripFieldTypeProcessors(savedPipeline);
    if (isEqual(savedBasePipeline, basePipeline)) return baseDocuments;
    try {
      return getSimulatedDocuments(
        await this.simulatePipeline(esClient, savedBasePipeline, samples, abortSignal)
      );
    } catch (error) {
      this.logger.debug(`Saved ingest pipeline could not be simulated: ${error}`);
      return [];
    }
  }

  /** Runs the pipeline over the samples as the current user. */
  private async simulatePipeline(
    esClient: ElasticsearchClient,
    pipeline: Pipeline,
    samples: string[],
    abortSignal?: AbortSignal
  ): Promise<estypes.IngestSimulateResponse> {
    try {
      return await esClient.ingest.simulate(
        {
          pipeline: pipeline as unknown as estypes.IngestPipeline,
          docs: samples.map((sample) => ({
            _source: { message: sample },
          })),
        },
        { signal: abortSignal }
      );
    } catch (e) {
      // A cancelled request or a missing privilege isn't a problem with the pipeline.
      if (abortSignal?.aborted || isSecurityExceptionError(e)) throw e;
      throw new Error(
        `Invalid ingest pipeline: ${getElasticsearchErrorReason(
          e as Error | ElasticsearchErrorLike
        )}`
      );
    }
  }

  private async assertValidFieldMappings(
    esClient: ElasticsearchClient,
    fieldMapping: FieldMappingEntry[],
    dataStreamId: string,
    abortSignal?: AbortSignal
  ): Promise<void> {
    const { valid, errors, cause } = await validateFieldMappings(
      esClient,
      fieldMapping,
      this.logger,
      abortSignal
    );
    if (valid) return;
    // A missing privilege isn't a problem with the mappings, so the route can report it as a 403.
    if (isSecurityExceptionError(cause)) throw cause;
    throw new InvalidFieldTypeChangeError(
      `Invalid field mappings for ${dataStreamId}: ${errors.join(', ')}`
    );
  }

  /** Resolves to true when an approved integration was sent back for approval. */
  private async resetApprovedStatus(integrationId: string): Promise<boolean> {
    assert(this.savedObjectService, 'Saved Objects service not initialized.');
    const integration = await this.savedObjectService.getIntegration(integrationId);
    if (integration.status !== TASK_STATUSES.approved) return false;
    // Only integrations approved before the ids were stored need the data streams.
    const dataStreams = Array.isArray(integration.metadata.last_approved_data_stream_ids)
      ? []
      : await this.savedObjectService.getAllDataStreams(integrationId);

    // From a fresh read, so concurrent reanalyses and deletes keep their id removals.
    let wasReset = false;
    await this.savedObjectService.updateIntegrationAttributes(integrationId, (current) => {
      wasReset = current.status === TASK_STATUSES.approved;
      if (!wasReset) return undefined;
      const newVersion = bumpMinorVersion(current.metadata?.version || '0.1.0');
      const title = current.metadata?.title ?? integrationId;
      const changelogEntry = this.createChangelogEntry(newVersion, title, current.changelog);
      return {
        ...current,
        last_updated_at: new Date().toISOString(),
        status: TASK_STATUSES.completed,
        changelog: [changelogEntry, ...(current.changelog ?? [])],
        metadata: { ...withStoredApprovedIds(current, dataStreams), version: newVersion },
      };
    });
    if (wasReset) {
      this.logger.debug(
        `Integration ${integrationId} status reset from approved to completed after data stream mutation`
      );
    }
    return wasReset;
  }

  private reportEditsSubmitted(payload: DataStreamEditsSubmittedPayload): void {
    try {
      this.analytics.reportEvent(
        AutomaticImportTelemetryEventType.DataStreamEditsSubmitted,
        payload
      );
    } catch (error) {
      this.logger.warn(`Failed to report data stream edits telemetry: ${error}`);
    }
  }

  private createChangelogEntry(
    version: string,
    title: string,
    existingChangelog?: ChangelogEntry[]
  ): ChangelogEntry {
    const isInitialRelease = !existingChangelog || existingChangelog.length === 0;
    return {
      version,
      changes: [
        {
          description: isInitialRelease ? `Initial release of ${title}` : `Updated ${title}`,
          type: 'enhancement',
          link: '',
        },
      ],
    };
  }

  public stop() {
    this.pluginStop$.next();
    this.pluginStop$.complete();
  }
}
