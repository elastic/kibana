/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type OpenApiDocument = Record<string, unknown>;

export type JsonSchema = Record<string, unknown>;

/** OpenAPI 3.0 schemas are an extended subset of draft-04; 3.1 and later use draft 2020-12. */
export type SchemaDialect = 'openapi-3.0' | 'draft-2020-12';

/** A loaded spec. Operations share it, and their schemas stay in place in its document. */
export interface ContractSpec {
  readonly document: OpenApiDocument;
  readonly dialect: SchemaDialect;
  /** The spec's name, when the emulator was given named specs. */
  readonly source?: string;
}

/**
 * A schema with its JSON pointer into the spec document, so refs resolve where they are.
 * OpenAPI 3.1 and later also allow the boolean schemas `true` and `false`.
 */
export interface SpecSchema {
  readonly pointer: string;
  readonly schema: JsonSchema | boolean;
}

/** A way a request or response breaks the contract, e.g. `query.limit` failing `maximum`. */
export interface Violation {
  readonly path: readonly string[];
  readonly code: string;
  readonly message: string;
}
