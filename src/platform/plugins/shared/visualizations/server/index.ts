/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PluginInitializerContext } from '@kbn/core/server';

//  This exports static code and TypeScript types,
//  as well as, Kibana Platform `plugin()` initializer.

export async function plugin(initializerContext: PluginInitializerContext) {
  const { VisualizationsPlugin } = await import('./plugin');
  return new VisualizationsPlugin(initializerContext);
}

export type { VisualizationsServerSetup, VisualizationsServerStart } from './types';
export type { LegacyPanelReplacement } from './legacy_panel_replacements/types';
export { toSerializedVis } from './saved_objects/to_serialized_vis';
