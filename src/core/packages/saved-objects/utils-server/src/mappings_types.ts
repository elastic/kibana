/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  SavedObjectsMappingProperties,
  SavedObjectsMappingPropertiesSafe,
} from '@kbn/core-saved-objects-server';
import type { VirtualVersionMap } from './model_version';

export interface IndexMapping {
  dynamic?: false | 'false' | 'strict';
  properties: SavedObjectsMappingProperties;
  _meta?: IndexMappingMeta;
}

export interface IndexMappingSafe extends IndexMapping {
  // Forbid `dynamic: false` so definitions match what ES stores (`dynamic: 'false'`).
  dynamic?: 'false' | 'strict';
  properties: SavedObjectsMappingPropertiesSafe;
}

export type IndexTypesMap = Record<string, string[]>;

export interface CommonAlgoIndexMappingMeta {
  mappingVersions?: VirtualVersionMap;
}

export interface V2AlgoIndexMappingMeta extends CommonAlgoIndexMappingMeta {
  /** @deprecated Replaced by mappingVersions */
  migrationMappingPropertyHashes?: { [k: string]: string };
  indexTypesMap?: IndexTypesMap;
}

export interface ZdtAlgoIndexMappingMeta extends CommonAlgoIndexMappingMeta {
  docVersions?: VirtualVersionMap;
  migrationState?: IndexMappingMigrationStateMeta;
}

export type IndexMappingMeta = V2AlgoIndexMappingMeta & ZdtAlgoIndexMappingMeta;

export interface IndexMappingMigrationStateMeta {
  convertingDocuments: boolean;
}
