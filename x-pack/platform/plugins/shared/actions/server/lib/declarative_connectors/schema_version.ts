/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DeclarativeConnectorSpecError } from './types';

/** The highest declarative spec `schemaVersion` this Kibana can read. */
export const SUPPORTED_SCHEMA_VERSION = 2;

/**
 * Format features added after schemaVersion 1, each with the lowest `schemaVersion` that may use it.
 * A spec using a feature declares at least that version, so a Kibana that predates the feature
 * refuses the spec (its parser only accepts the versions it knows) instead of misreading it.
 * Features that ship in the same release share a version; a later batch gets the next number, and
 * SUPPORTED_SCHEMA_VERSION rises with the release that implements it.
 */
export const SCHEMA_VERSION_FEATURES = {
  conditional_values: 2,
  request_variants: 2,
  template_filters: 2,
  // Planned for a later batch, not implemented yet.
  input_constraints: 3,
  response_types: 3,
  pagination: 3,
  multiple_urls: 3,
} as const;

export type DeclarativeFormatFeature = keyof typeof SCHEMA_VERSION_FEATURES;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Throws when a parsed document declares an integer `schemaVersion` above the supported maximum.
 * Other shapes are left to the schema validation, which reports them.
 */
export const assertSupportedSchemaVersion = (parsed: unknown): void => {
  const schemaVersion = isRecord(parsed) ? parsed.schemaVersion : undefined;
  if (Number.isInteger(schemaVersion) && (schemaVersion as number) > SUPPORTED_SCHEMA_VERSION) {
    throw new DeclarativeConnectorSpecError(
      `Declarative connector definition uses schemaVersion ${schemaVersion}, but this Kibana supports up to schemaVersion ${SUPPORTED_SCHEMA_VERSION}.`
    );
  }
};

/**
 * Returns an error when the spec uses a feature that needs a higher schemaVersion than it declares,
 * and undefined otherwise.
 */
export const getSchemaVersionFeatureError = (
  spec: { schemaVersion: number },
  usedFeatures: Iterable<DeclarativeFormatFeature>
): DeclarativeConnectorSpecError | undefined => {
  const { schemaVersion } = spec;
  const tooNew = [...new Set(usedFeatures)]
    .filter((feature) => SCHEMA_VERSION_FEATURES[feature] > schemaVersion)
    .map((feature) => `"${feature}" (needs schemaVersion ${SCHEMA_VERSION_FEATURES[feature]})`);
  if (tooNew.length === 0) {
    return undefined;
  }
  return new DeclarativeConnectorSpecError(
    `Declarative connector definition declares schemaVersion ${schemaVersion} but uses ${tooNew.join(
      ', '
    )}.`
  );
};
