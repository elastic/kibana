/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createDefaultInspectorAdapters } from '@kbn/expressions-plugin/public';
import type { Adapters } from '@kbn/inspector-plugin/public';
import type { Vis } from '../vis';

/**
 * Returns the inspector adapters for a visualization type.
 * Uses the type's own `inspectorAdapters` (calling it when it is a factory),
 * falling back to the default expression adapters when the type defines none.
 */
export const getVisTypeInspectorAdapters = (visType: Vis['type']): Adapters => {
  const { inspectorAdapters } = visType;
  const adapters =
    typeof inspectorAdapters === 'function' ? inspectorAdapters() : inspectorAdapters;
  return adapters ?? createDefaultInspectorAdapters();
};
