/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CatalogDefinitionRef } from './types';

export const CONNECTOR_TYPE_CATALOG_INDEX = '.kibana_connector_type_catalog';
export const CATALOG_MANIFEST_DOC_ID = 'manifest';

export const getCatalogDefinitionDocId = ({ id, version }: CatalogDefinitionRef): string =>
  `definition:${id}@${version}`;

export const getCatalogAssetDocId = (sha256: string): string => `asset:${sha256}`;

// Bounds the Elasticsearch reads of the first load. Building and registering the types runs after the read and is not cut short.
export const CATALOG_START_LOAD_TIMEOUT_MS = 30_000;

// Bounds the sync at start, which can download a whole catalog. The first load still runs after it.
export const CATALOG_START_SYNC_TIMEOUT_MS = 5 * 60_000;

// Longest a request waits for the first load before it continues with in-tree types only.
export const CATALOG_REQUEST_WAIT_MS = 10_000;

// Most definitions and icons one catalog manifest can list. Same default as the remote source setting.
export const CATALOG_MAX_MANIFEST_ENTRIES = 1000;

// Limits of each catalog file request. #308540 makes them settings of the remote source.
export const CATALOG_REQUEST_TIMEOUT_MS = 30_000;
export const CATALOG_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
