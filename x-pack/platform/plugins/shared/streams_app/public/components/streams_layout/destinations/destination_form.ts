/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { collectUnitComponentIds, getSignalTargetsWritePatterns } from '@kbn/streams-schema';
import { MAX_RESOLVE_INDEX_PATTERNS } from '@kbn/streams-plugin/common';
import { createDestinationId, getDestinationNameValidationError } from './destination_helpers';
import {
  DESTINATION_SIGNALS,
  getDestinationCreateSpec,
  getFormDestinationSignals,
  localElasticsearchCredentialName,
  PREFIXED_DESTINATION_SIGNALS,
  SIGNAL_INDEX_FIELDS,
  validateAutoWritePattern,
  validateDocsWritePattern,
  validateFreeFormIndexName,
  validateOtelName,
} from './destination_models';
import { getDestinationTypeDefinition } from './destination_type_registry';
import {
  getRemoteIndexBySignal,
  remoteElasticsearchCredentialName,
} from './remote_elasticsearch_destination_models';
import { s3CredentialNames, usesS3RoleArn, validateS3RoleArn } from './s3_destination_models';
import { getVisibleFormErrors } from '../visible_form_errors';
import type {
  DestinationCreationFormData,
  DestinationCreationFormErrors,
  DestinationCreationFormField,
  DestinationSignal,
  ElasticsearchDestinationFormData,
  RemoteElasticsearchConnectionErrors,
  RemoteElasticsearchDestinationFormData,
  S3DestinationFormData,
  S3FieldsErrors,
} from './types';
import type { Unit } from '../../../services/unit_repository';

const MAX_CREDENTIAL_NAME_LENGTH = 256;
const MAX_REMOTE_ENDPOINT_LENGTH = 2048;
// Format and default-ignorable characters are invisible, and `new URL()` drops them from the host.
const REMOTE_ENDPOINT_RAW_INVALID_CHARACTERS = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\\]/u;
// `new URL()` repairs `https:example.com`, drops tabs and accepts `%` escapes that Go's `url.Parse`
// downstream rejects, so the raw shape is checked first.
const REMOTE_ENDPOINT_SHAPE = /^https:\/\/[^\s/?#@%]+(\/(?:[^\s?#%]|%[0-9A-Fa-f]{2})*)?$/;
const S3_BUCKET_MIN_LENGTH = 3;
const S3_BUCKET_MAX_LENGTH = 63;

const getS3Errors = (s3: S3DestinationFormData): S3FieldsErrors => {
  const bucket = s3.bucket.trim();
  const errors: S3FieldsErrors = {
    region: s3.region.trim() ? undefined : 'required',
    bucket: !bucket
      ? 'required'
      : bucket.length < S3_BUCKET_MIN_LENGTH || bucket.length > S3_BUCKET_MAX_LENGTH
        ? 'invalid'
        : undefined,
  };
  if (usesS3RoleArn(s3)) {
    return { ...errors, roleArn: validateS3RoleArn(s3.roleArn ?? '') };
  }
  return {
    ...errors,
    accessKeyId: s3.accessKeyId.trim() ? undefined : 'required',
    secretAccessKey: s3.secretAccessKey.trim() ? undefined : 'required',
  };
};

const collectReferencedCredentialNames = (unitDefinition: Unit): Set<string> => {
  const { sources = [], processors = [], destinations = [] } = unitDefinition.unit;
  const names = new Set<string>();
  for (const component of [...sources, ...processors, ...destinations]) {
    for (const { value } of component.config ?? []) {
      if (
        typeof value === 'object' &&
        value !== null &&
        'credential' in value &&
        typeof value.credential === 'string'
      ) {
        names.add(value.credential);
      }
    }
  }
  return names;
};

/** Credential names derive from the node id, so the name can overflow or collide with them. */
const getCredentialNameError = ({
  destinationName,
  unitDefinition,
  reservedIds,
  getCredentialNames,
}: {
  destinationName: string;
  unitDefinition: Unit;
  reservedIds: readonly string[];
  getCredentialNames: (id: string) => string[];
}): 'tooLong' | 'credentialConflict' | undefined => {
  const id = createDestinationId({
    name: destinationName,
    existingIds: [...collectUnitComponentIds(unitDefinition.unit), ...reservedIds],
  });
  const credentialNames = getCredentialNames(id);
  if (credentialNames.some((name) => name.length > MAX_CREDENTIAL_NAME_LENGTH)) {
    return 'tooLong';
  }
  const referenced = collectReferencedCredentialNames(unitDefinition);
  return credentialNames.some((name) => referenced.has(name)) ? 'credentialConflict' : undefined;
};

// Not `URL.canParse`, which the jsdom that Jest runs on does not have.
const canParseUrl = (endpoint: string): boolean => {
  try {
    return Boolean(new URL(endpoint));
  } catch {
    return false;
  }
};

/** A loop, because a `/ +$/` regex backtracks quadratically on a long run of spaces. */
const trimPlainSpaces = (value: string): string => {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === ' ') {
    start++;
  }
  while (end > start && value[end - 1] === ' ') {
    end--;
  }
  return value.slice(start, end);
};

/** Trims only plain spaces, so the value validated here is the value saved. */
export const validateRemoteEndpoint = (value: string): 'required' | 'invalid' | undefined => {
  if (REMOTE_ENDPOINT_RAW_INVALID_CHARACTERS.test(value)) {
    return 'invalid';
  }
  const endpoint = trimPlainSpaces(value);
  if (!endpoint) {
    return 'required';
  }
  if (endpoint.length > MAX_REMOTE_ENDPOINT_LENGTH || !REMOTE_ENDPOINT_SHAPE.test(endpoint)) {
    return 'invalid';
  }
  return canParseUrl(endpoint) ? undefined : 'invalid';
};

/** Matches the saved node's supported_telemetry: every signal in Auto, the filled ones in Fixed. */
const getRemoteDestinationSignals = (
  remoteElasticsearch: RemoteElasticsearchDestinationFormData
): readonly DestinationSignal[] => {
  if (remoteElasticsearch.auto) {
    return DESTINATION_SIGNALS;
  }
  const indexBySignal = getRemoteIndexBySignal(remoteElasticsearch);
  return DESTINATION_SIGNALS.filter((signal) => indexBySignal[signal]);
};

type RemoteElasticsearchErrors = RemoteElasticsearchConnectionErrors &
  Pick<
    DestinationCreationFormErrors,
    'staticIndexes' | 'logsIndex' | 'metricsIndex' | 'tracesIndex' | 'docsIndex'
  >;

const getRemoteElasticsearchErrors = (
  remoteElasticsearch: RemoteElasticsearchDestinationFormData
): RemoteElasticsearchErrors => {
  const errors: RemoteElasticsearchErrors = {
    endpoint: validateRemoteEndpoint(remoteElasticsearch.endpoint),
    apiKey: remoteElasticsearch.apiKey.trim() ? undefined : 'required',
  };
  if (remoteElasticsearch.auto) {
    return errors;
  }
  if (getRemoteDestinationSignals(remoteElasticsearch).length === 0) {
    errors.staticIndexes = 'required';
  }
  for (const signal of PREFIXED_DESTINATION_SIGNALS) {
    const error = validateOtelName(remoteElasticsearch.staticNames[signal]);
    if (error) {
      errors[SIGNAL_INDEX_FIELDS[signal]] = error;
    }
  }
  const docsIndexError = validateFreeFormIndexName(remoteElasticsearch.docsIndex);
  if (docsIndexError) {
    errors.docsIndex = docsIndexError;
  }
  return errors;
};

type LocalElasticsearchErrors = Pick<
  DestinationCreationFormErrors,
  | 'staticIndexes'
  | 'customSignals'
  | 'logsIndex'
  | 'metricsIndex'
  | 'tracesIndex'
  | 'docsIndex'
  | 'docsWritePatterns'
>;

const getDocsWritePatternsError = (
  elasticsearch: ElasticsearchDestinationFormData
): LocalElasticsearchErrors['docsWritePatterns'] => {
  const { docsWritePatterns } = elasticsearch;
  if (docsWritePatterns.length === 0) {
    return 'required';
  }
  const entryErrors = docsWritePatterns.flatMap((pattern) => {
    const error = validateDocsWritePattern(pattern);
    return error ? [{ pattern, error }] : [];
  });
  if (entryErrors.length > 0) {
    return entryErrors;
  }
  // Only docs can overflow the API key route's pattern cap (OTel adds at most three).
  const keyScope = getSignalTargetsWritePatterns(getDestinationCreateSpec(elasticsearch));
  return keyScope.length > MAX_RESOLVE_INDEX_PATTERNS ? 'tooMany' : undefined;
};

const getLocalElasticsearchErrors = (
  elasticsearch: ElasticsearchDestinationFormData
): LocalElasticsearchErrors => {
  const errors: LocalElasticsearchErrors = {};
  if (elasticsearch.auto) {
    if (!elasticsearch.useCustomWritePatterns) {
      return errors;
    }
    if (elasticsearch.customSignals.length === 0) {
      errors.customSignals = 'required';
    }
    for (const signal of elasticsearch.customSignals.filter((candidate) => candidate !== 'docs')) {
      const field = SIGNAL_INDEX_FIELDS[signal];
      const error = elasticsearch[field].trim()
        ? validateAutoWritePattern(signal, elasticsearch[field])
        : 'required';
      if (error) {
        errors[field] = error;
      }
    }
    if (elasticsearch.customSignals.includes('docs')) {
      const docsWritePatternsError = getDocsWritePatternsError(elasticsearch);
      if (docsWritePatternsError) {
        errors.docsWritePatterns = docsWritePatternsError;
      }
    }
    return errors;
  }
  if (getFormDestinationSignals(elasticsearch).length === 0) {
    errors.staticIndexes = 'required';
  }
  for (const signal of PREFIXED_DESTINATION_SIGNALS) {
    const error = validateOtelName(elasticsearch.staticNames[signal]);
    if (error) {
      errors[SIGNAL_INDEX_FIELDS[signal]] = error;
    }
  }
  const docsIndexError = validateFreeFormIndexName(elasticsearch.docsIndex);
  if (docsIndexError) {
    errors.docsIndex = docsIndexError;
  }
  return errors;
};

export const getDestinationCreationFormErrors = ({
  formData,
  unitDefinition,
  mapUnitDefinition = unitDefinition,
  reservedIds = [],
}: {
  formData: DestinationCreationFormData;
  unitDefinition: Unit;
  /** The name is checked only against the Map, so a destination removed there frees its name. */
  mapUnitDefinition?: Unit;
  /** Ids the new destination cannot take although the unit lacks them, such as undone drafts. */
  reservedIds?: readonly string[];
}): DestinationCreationFormErrors => {
  if (formData.storageKind === 'external_storage') {
    const destinationName =
      getDestinationNameValidationError({
        destinationName: formData.destinationName,
        unitDefinition: mapUnitDefinition,
        signals: DESTINATION_SIGNALS,
      }) ??
      getCredentialNameError({
        destinationName: formData.destinationName,
        unitDefinition,
        reservedIds,
        getCredentialNames: (id) =>
          usesS3RoleArn(formData.s3) ? [] : Object.values(s3CredentialNames(id)),
      });
    return { destinationName, ...getS3Errors(formData.s3) };
  }
  if (formData.storageKind === 'remote_elasticsearch') {
    const { remoteElasticsearch } = formData;
    const destinationName =
      getDestinationNameValidationError({
        destinationName: formData.destinationName,
        unitDefinition: mapUnitDefinition,
        signals: getRemoteDestinationSignals(remoteElasticsearch),
      }) ??
      getCredentialNameError({
        destinationName: formData.destinationName,
        unitDefinition,
        reservedIds,
        getCredentialNames: (id) => [remoteElasticsearchCredentialName(id)],
      });
    return { destinationName, ...getRemoteElasticsearchErrors(remoteElasticsearch) };
  }
  const errors: DestinationCreationFormErrors = {
    destinationName:
      getDestinationNameValidationError({
        destinationName: formData.destinationName,
        unitDefinition: mapUnitDefinition,
        signals: getFormDestinationSignals(formData.elasticsearch),
      }) ??
      getCredentialNameError({
        destinationName: formData.destinationName,
        unitDefinition,
        reservedIds,
        getCredentialNames: (id) => [localElasticsearchCredentialName(id)],
      }),
  };
  return { ...errors, ...getLocalElasticsearchErrors(formData.elasticsearch) };
};

type FormFieldPath =
  | 'destinationName'
  | `elasticsearch.${keyof ElasticsearchDestinationFormData}`
  | `remoteElasticsearch.${keyof RemoteElasticsearchDestinationFormData}`
  | `s3.${keyof S3DestinationFormData}`;

/** Form inputs whose touched state reveals each error. */
const ERROR_FIELD_PATHS: Record<DestinationCreationFormField, readonly FormFieldPath[]> = {
  destinationName: ['destinationName'],
  staticIndexes: [
    'elasticsearch.logsIndex',
    'elasticsearch.metricsIndex',
    'elasticsearch.tracesIndex',
    'elasticsearch.docsIndex',
    'remoteElasticsearch.logsIndex',
    'remoteElasticsearch.metricsIndex',
    'remoteElasticsearch.tracesIndex',
    'remoteElasticsearch.docsIndex',
  ],
  customSignals: ['elasticsearch.customSignals'],
  logsIndex: ['elasticsearch.logsIndex', 'remoteElasticsearch.logsIndex'],
  metricsIndex: ['elasticsearch.metricsIndex', 'remoteElasticsearch.metricsIndex'],
  tracesIndex: ['elasticsearch.tracesIndex', 'remoteElasticsearch.tracesIndex'],
  docsIndex: ['elasticsearch.docsIndex', 'remoteElasticsearch.docsIndex'],
  docsWritePatterns: ['elasticsearch.docsWritePatterns'],
  endpoint: ['remoteElasticsearch.endpoint'],
  apiKey: ['remoteElasticsearch.apiKey'],
  region: ['s3.region'],
  bucket: ['s3.bucket'],
  accessKeyId: ['s3.accessKeyId'],
  secretAccessKey: ['s3.secretAccessKey'],
  roleArn: ['s3.roleArn'],
};

export const getVisibleDestinationFormErrors = ({
  errors,
  touchedFields,
  dirtyFields,
  isSubmitted,
}: {
  errors: DestinationCreationFormErrors;
  touchedFields: object;
  dirtyFields?: object;
  isSubmitted: boolean;
}): DestinationCreationFormErrors =>
  getVisibleFormErrors({
    errors,
    touchedFields,
    dirtyFields,
    revealWhenDirty: ['destinationName'],
    isSubmitted,
    fieldPaths: ERROR_FIELD_PATHS,
  });

export const canSubmitDestinationForm = ({
  formData,
  unitDefinition,
  mapUnitDefinition,
  reservedIds,
}: {
  formData: DestinationCreationFormData;
  unitDefinition: Unit;
  mapUnitDefinition?: Unit;
  reservedIds?: readonly string[];
}): boolean => {
  if (!getDestinationTypeDefinition(formData.storageKind).available) {
    return false;
  }
  if (!formData.destinationName.trim()) {
    return false;
  }
  const errors = getDestinationCreationFormErrors({
    formData,
    unitDefinition,
    mapUnitDefinition,
    reservedIds,
  });
  return Object.values(errors).every((error) => !error);
};
