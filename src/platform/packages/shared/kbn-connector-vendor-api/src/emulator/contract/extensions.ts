/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Marks the document of an AWS JSON RPC service: its protocol version and target prefix. */
export const AWS_JSON_EXTENSION = 'x-amz-json';

/** AutoRest's second Paths object, for paths that only differ in fixed query parameters. */
export const MS_PATHS_EXTENSION = 'x-ms-paths';

/**
 * Keeps the Swagger 2.0 `collectionFormat` of a path or header parameter that OpenAPI 3 can't
 * express, such as `pipes`, so its array is read with that delimiter.
 */
export const COLLECTION_FORMAT_EXTENSION = 'x-collection-format';

/** Marks a path parameter whose value spans segments, such as an object key with slashes. */
export const MS_SKIP_URL_ENCODING_EXTENSION = 'x-ms-skip-url-encoding';

/** Lists the fixed query parameters of an operation that requests may leave out. */
export const OPTIONAL_FIXED_QUERY_EXTENSION = 'x-optional-fixed-query';

/** Marks a server variable that is also the operation's leading path parameter. */
export const PATH_PARAMETER_EXTENSION = 'x-path-parameter';

/** Describes how a map schema is serialized as XML, which OpenAPI's `xml` object can't. */
export const XML_MAP_EXTENSION = 'x-smithy-xml-map';

/** The extensions the emulator reads at the root of a document. */
export const DOCUMENT_EXTENSIONS = [AWS_JSON_EXTENSION, MS_PATHS_EXTENSION] as const;

/**
 * The extensions the emulator reads on objects within a document (parameters, schemas, server
 * variables and operations). Their values are data, not spec objects.
 */
export const SPEC_OBJECT_EXTENSIONS = [
  COLLECTION_FORMAT_EXTENSION,
  MS_SKIP_URL_ENCODING_EXTENSION,
  OPTIONAL_FIXED_QUERY_EXTENSION,
  PATH_PARAMETER_EXTENSION,
  XML_MAP_EXTENSION,
] as const;
