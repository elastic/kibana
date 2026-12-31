/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DeclarativeConnectorSpecError } from './types';

/**
 * The highest declarative spec `schemaVersion` this Kibana can read. It stays at 1 until specs ship
 * to customers: until then no released Kibana reads them, so a new format feature needs no new
 * version. After that, a feature an older Kibana would misread has to raise it.
 */
export const SUPPORTED_SCHEMA_VERSION = 1;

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
