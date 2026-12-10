/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegistryBackendFactory } from '../types';
import { createEprBackend } from './epr/epr_backend';
import { createFolderBackend } from './folder/folder_backend';

/**
 * The kinds of registry the plugin speaks, by the value of xpack.packageRegistry.backend.
 * Another one, such as the Workflows library CDN, is a new entry here.
 */
export const REGISTRY_BACKENDS = {
  epr: createEprBackend,
  folder: createFolderBackend,
} as const satisfies Record<string, RegistryBackendFactory>;
