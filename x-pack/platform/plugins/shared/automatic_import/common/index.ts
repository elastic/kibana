/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  UPLOAD_SAMPLES_MAX_LINE_LENGTH,
  UPLOAD_SAMPLES_MAX_LINES,
  UPLOAD_SAMPLES_MAX_REQUEST_BYTES,
  normalizeLogSamplesFromFileContent,
  normalizeLogLinesForUpload,
} from './upload_samples_limits';

export type { NormalizeLogSamplesResult } from './upload_samples_limits';

export {
  LOG_SAMPLE_SIGNATURE_BYTES,
  validateLogSampleContent,
  validateLogSampleFileName,
  validateLogSampleFileSignature,
} from './log_sample_validation';

export type {
  LogSampleContentValidationResult,
  LogSampleValidationResult,
} from './log_sample_validation';

export type {
  ApproveIntegrationRequest,
  CreateAutoImportIntegrationResponse,
  GetAutoImportIntegrationResponse,
  GetAllAutoImportIntegrationsResponse,
  UpdateAutoImportIntegrationRequestBody,
  UpdateAutoImportIntegrationRequestParams,
} from './model/api/integrations/integration.gen';

export {
  ApproveAutoImportIntegrationRequestBody,
  ApproveAutoImportIntegrationRequestParams,
  CreateAutoImportIntegrationRequestBody,
  DeleteAutoImportIntegrationRequestParams,
  DownloadAutoImportIntegrationRequestParams,
  DownloadAutoImportIntegrationRequestQuery,
  DownloadIntentEnum,
  GetAutoImportIntegrationRequestParams,
} from './model/api/integrations/integration.gen';

export {
  UploadSamplesToDataStreamRequestBody,
  UploadSamplesToDataStreamRequestParams,
  UploadSamplesToDataStreamResponse,
  DeleteDataStreamRequestParams,
  ReanalyzeDataStreamRequestParams,
  ReanalyzeDataStreamRequestBody,
  ApplyDataStreamEditsRequestBody,
  ApplyDataStreamEditsRequestParams,
} from './model/api/data_streams/data_stream.gen';

export {
  isUnsafeProperty,
  mergeObjectElements,
  mergeSamples,
  mergeValueTypes,
} from './merge_samples';

export type {
  ApplyDataStreamEditsResponse,
  ApprovedFieldType,
  DataStreamEditsFailure,
  DataStreamEditsResult,
  DataStreamResults,
  FieldMapping,
  FieldTypeChange,
  FieldTypeError,
  FieldTypeOverride,
  PipelineErrors,
} from './model/api/data_streams/data_stream.gen';

export {
  getConvertType,
  getFieldTypeProcessorTag,
  getGeneratedConvertTypes,
  hasMixedArrayShape,
  readBackFieldTypeProcessors,
  stripFieldTypeProcessors,
  syncFieldTypeProcessors,
} from './field_type_processors';
export type { FieldTypeEdit, PipelineDefinition } from './field_type_processors';

export {
  SUPPORTED_FIELD_TYPES,
  MAX_FIELD_TYPE_OVERRIDES,
  APPLY_DATA_STREAM_EDITS_MAX_REQUEST_BYTES,
  isSupportedFieldType,
  getFieldTypeCompatibility,
  getFieldValue,
} from './field_type_compatibility';
export type { FieldTypeCompatibility, FieldTypeIssue } from './field_type_compatibility';

export type {
  Integration,
  DataStream,
  InputType,
  TaskStatusEnum,
  TaskStatus,
  IntegrationResponse,
  DataStreamResponse,
  AllIntegrationsResponseIntegration,
  OriginalSource,
  OriginalSourceType,
  LangSmithOptions,
} from './model/common_attributes.gen';

export {
  AutomaticImportTelemetryEventType,
  type CreateIntegrationPageLoadedPayload,
  type EditIntegrationPageLoadedPayload,
  type DataStreamFlyoutOpenedPayload,
  type EditDataStreamFlyoutOpenedPayload,
  type AnalyzeLogsTriggeredPayload,
  type EditPipelineTabOpenedPayload,
  type CodeEditorCopyClickedPayload,
  type DataStreamCreationCompletePayload,
  type IntegrationInstalledPayload,
  type ManageIntegrationsTableViewedPayload,
  type UploadIntegrationClickedPayload,
  type CancelButtonClickedPayload,
  type DoneButtonClickedPayload,
  type ReviewApproveMenuClickedPayload,
  type IntegrationDownloadZipClickedPayload,
  type ApproveModalCancelClickedPayload,
  type ApproveModalApproveClickedPayload,
  type ApproveModalApproveWithAutoInstallClickedPayload,
  type DataStreamDeleteConfirmedPayload,
  type DataStreamRefreshConfirmedPayload,
  type PipelineEditedPayload,
  type DataStreamEditsOutcome,
  type DataStreamEditsSubmittedPayload,
  type AutomaticImportTelemetryEventPayload,
} from './telemetry/types';

export { MAX_STRING_LENGTH, MAX_USER_CONTEXT_DESCRIPTION_LENGTH } from './constants';

export { getDataStreamEditState } from './data_stream_edit_state';
export type { DataStreamEditState } from './data_stream_edit_state';

export {
  DATA_STREAM_PHASES,
  DATA_STREAM_PHASE_ORDER,
  getDataStreamPhaseIndex,
  getDataStreamPhaseProgress,
} from './phases';
export type { DataStreamPhase } from './phases';
