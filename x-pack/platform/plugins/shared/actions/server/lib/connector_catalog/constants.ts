/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CatalogDefinitionRef } from './types';

export const CONNECTOR_TYPE_CATALOG_INDEX = '.kibana_connector_type_catalog';
export const CATALOG_MANIFEST_DOC_ID = 'manifest';
export const CATALOG_MANIFEST_FILE_NAME = 'catalog.json';
export const CATALOG_PACKAGE_ROOT = 'img/connector_catalog';
export const CATALOG_PACKAGE_MAX_ENTRIES = 10_000;
export const CATALOG_PACKAGE_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

export const getCatalogDefinitionDocId = ({ id, version }: CatalogDefinitionRef): string =>
  `definition:${id}@${version}`;

export const getCatalogAssetDocId = (sha256: string): string => `asset:${sha256}`;

// Bounds the Elasticsearch reads of the first load. Building and registering the types runs after the read and is not cut short.
export const CATALOG_START_LOAD_TIMEOUT_MS = 30_000;

// Longest a request waits for the first load before it continues with in-tree types only.
export const CATALOG_REQUEST_WAIT_MS = 10_000;
