/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// EUI ships no declarations for these internal modules, which `eui_icon_cache.ts` needs.
declare module '@elastic/eui/es/components/icon/icon_map' {
  export const typeToPathMap: Record<string, unknown>;
}

declare module '@elastic/eui/es/components/icon/icon' {
  import type { ComponentType } from 'react';

  export const appendIconComponentCache: (cache: Record<string, ComponentType>) => void;
}
