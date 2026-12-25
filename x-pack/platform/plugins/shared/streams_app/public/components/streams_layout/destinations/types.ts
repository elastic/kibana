/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  OtelDataStreamName,
  OtelDataStreamNameError,
  UnitDestinationSignal,
  UnitDestinationSignalTargets,
} from '@kbn/streams-schema';
import type { DestinationNameValidationError } from './destination_helpers';
/**
 * Destination storage choices shown in the create form.
 * Add a kind here, a fields component, and a registry entry to introduce another type.
 */
export type DestinationStorageKind =
  | 'local_elasticsearch'
  | 'remote_elasticsearch'
  | 'external_storage';

/** Working name until the backend settles it: https://github.com/elastic/ingest-dev/issues/10236 */
export const REMOTE_ELASTICSEARCH_TYPE = 'remote_elasticsearch' as const;

/** Unit destination types the UI can list and create. */
export type DestinationType = 'elasticsearch' | typeof REMOTE_ELASTICSEARCH_TYPE | 's3';

export type DestinationSignal = UnitDestinationSignal;
/** Signals whose fixed indices are named `<signal>-<dataset>.otel-<namespace>`. */
export type PrefixedDestinationSignal = Exclude<DestinationSignal, 'docs'>;
/** How an Elasticsearch destination chooses its indices. */
export type DestinationIndexMode = 'static' | 'auto';

export type FreeFormIndexValidationError =
  | 'template'
  | 'invalidName'
  | 'uppercase'
  | 'invalidCharacter';

export type DocsWritePatternValidationError =
  | 'template'
  | 'tooLong'
  | 'uppercase'
  | 'invalidCharacter'
  | 'docsPrefix';

/** An empty dataset means the signal is not sent, so it is not an error in the form. */
export type OtelNameValidationError = Exclude<OtelDataStreamNameError, 'datasetRequired'>;

export type AutoWritePatternValidationError =
  | 'required'
  | 'tooLong'
  | 'uppercase'
  | 'invalidCharacter'
  | 'signalPattern';

/** Per-signal destination settings, read from (or written to) telemetry-scoped unit config entries. */
export type DestinationSignalTargets = UnitDestinationSignalTargets;

interface DestinationViewModelBase {
  id: string;
  name: string;
  description?: string;
  signals: DestinationSignal[];
}

export interface ElasticsearchDestinationViewModel
  extends DestinationViewModelBase, DestinationSignalTargets {
  type: 'elasticsearch';
  mode: DestinationIndexMode;
}

/** Access keys are never read into the view model, only their presence is shown. */
export interface S3DestinationViewModel extends DestinationViewModelBase {
  type: 's3';
  bucket: string;
  region: string;
  prefix?: string;
  /** Set for a destination that assumes a role instead of using access keys. */
  roleArn?: string;
}

/** The API key is never read into the view model. */
export interface RemoteElasticsearchDestinationViewModel extends DestinationViewModelBase {
  type: typeof REMOTE_ELASTICSEARCH_TYPE;
  endpoint: string;
  mode: DestinationIndexMode;
  /** Unscoped index, or the per-signal ones. Empty in auto. */
  indexBySignal: Partial<Record<DestinationSignal, string>>;
}

export type DestinationViewModel =
  | ElasticsearchDestinationViewModel
  | RemoteElasticsearchDestinationViewModel
  | S3DestinationViewModel;

/** Fixed mode: one name composed onto every signal, or a name per signal. */
export type StaticIndexNaming = 'shared' | 'perSignal';

/** Fixed mode name parts, kept apart from the composed index so a half-typed name survives. */
export type StaticNames = Record<PrefixedDestinationSignal, OtelDataStreamName>;

/** Per-type form state. Each destination type owns its own slice. */
export interface ElasticsearchDestinationFormData {
  /** When true, omit `index` so ES composes names from document metadata. */
  auto: boolean;
  /** Auto only: accept just `customSignals`, each limited to its write pattern. */
  useCustomWritePatterns: boolean;
  customSignals: DestinationSignal[];
  staticNaming: StaticIndexNaming;
  staticNames: StaticNames;
  /** Static index, or auto write pattern, for logs. */
  logsIndex: string;
  metricsIndex: string;
  tracesIndex: string;
  /** Fixed only. Never composed from the shared OTel name. */
  docsIndex: string;
  /** Auto custom only. */
  docsWritePatterns: string[];
}

/** Remote indices are full names: no signal prefix and no write patterns. */
export interface RemoteElasticsearchDestinationFormData extends Pick<
  ElasticsearchDestinationFormData,
  | 'auto'
  | 'staticNaming'
  | 'staticNames'
  | 'logsIndex'
  | 'metricsIndex'
  | 'tracesIndex'
  | 'docsIndex'
> {
  endpoint: string;
  apiKey: string;
}

export type S3AuthMethod = 'role_arn' | 'access_keys';

export interface S3DestinationFormData {
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Only the form with the role ARN flag on sets it. Unset is access keys, as with the flag off. */
  authMethod?: S3AuthMethod;
  roleArn?: string;
}

export interface DestinationCreationFormData {
  storageKind: DestinationStorageKind;
  destinationName: string;
  description: string;
  elasticsearch: ElasticsearchDestinationFormData;
  remoteElasticsearch: RemoteElasticsearchDestinationFormData;
  s3: S3DestinationFormData;
}

export type S3BucketValidationError = 'required' | 'invalid';

export interface DocsWritePatternEntryError {
  pattern: string;
  error: DocsWritePatternValidationError;
}

export type SignalIndexValidationError = OtelNameValidationError | AutoWritePatternValidationError;

export interface DestinationCreationFormErrors {
  destinationName?: DestinationNameValidationError;
  staticIndexes?: 'required';
  customSignals?: 'required';
  logsIndex?: SignalIndexValidationError;
  metricsIndex?: SignalIndexValidationError;
  tracesIndex?: SignalIndexValidationError;
  docsIndex?: FreeFormIndexValidationError;
  /** Undefined when no entry fails, never an empty list. */
  docsWritePatterns?: 'required' | 'tooMany' | DocsWritePatternEntryError[];
  endpoint?: 'required' | 'invalid';
  apiKey?: 'required';
  region?: 'required';
  bucket?: S3BucketValidationError;
  accessKeyId?: 'required';
  secretAccessKey?: 'required';
  roleArn?: 'required' | 'invalid';
}

export type DestinationCreationFormField = keyof DestinationCreationFormErrors;

export type RemoteElasticsearchConnectionErrors = Pick<
  DestinationCreationFormErrors,
  'endpoint' | 'apiKey'
>;

export type S3FieldsErrors = Pick<
  DestinationCreationFormErrors,
  'region' | 'bucket' | 'accessKeyId' | 'secretAccessKey' | 'roleArn'
>;

const EMPTY_OTEL_NAME: OtelDataStreamName = { dataset: '', namespace: 'default' };

export const EMPTY_STATIC_NAMES: StaticNames = {
  logs: EMPTY_OTEL_NAME,
  metrics: EMPTY_OTEL_NAME,
  traces: EMPTY_OTEL_NAME,
};

export const EMPTY_ELASTICSEARCH_DESTINATION_FORM: ElasticsearchDestinationFormData = {
  auto: true,
  useCustomWritePatterns: false,
  customSignals: [],
  staticNaming: 'shared',
  staticNames: EMPTY_STATIC_NAMES,
  logsIndex: '',
  metricsIndex: '',
  tracesIndex: '',
  docsIndex: '',
  docsWritePatterns: [],
};

export const EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM: RemoteElasticsearchDestinationFormData = {
  auto: true,
  staticNaming: 'shared',
  staticNames: EMPTY_STATIC_NAMES,
  logsIndex: '',
  metricsIndex: '',
  tracesIndex: '',
  docsIndex: '',
  endpoint: '',
  apiKey: '',
};

export const EMPTY_S3_DESTINATION_FORM: S3DestinationFormData = {
  region: '',
  bucket: '',
  prefix: '',
  accessKeyId: '',
  secretAccessKey: '',
};

export const EMPTY_DESTINATION_CREATION_FORM: DestinationCreationFormData = {
  storageKind: 'local_elasticsearch',
  destinationName: '',
  description: '',
  elasticsearch: EMPTY_ELASTICSEARCH_DESTINATION_FORM,
  remoteElasticsearch: EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM,
  s3: EMPTY_S3_DESTINATION_FORM,
};

/** The empty form with the role ARN flag on, where Role ARN is the default. */
export const EMPTY_ROLE_ARN_DESTINATION_CREATION_FORM: DestinationCreationFormData = {
  ...EMPTY_DESTINATION_CREATION_FORM,
  s3: { ...EMPTY_S3_DESTINATION_FORM, authMethod: 'role_arn', roleArn: '' },
};
