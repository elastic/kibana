/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { PluginsService } from './src/plugins_service';
export type {
  InternalPluginsServiceSetup,
  InternalPluginsServiceStart,
  DiscoveredPlugins,
} from './src/plugins_service';
export { config } from './src/plugins_config';
export {
  ENABLE_ALL_PLUGINS_CONFIG_PATH,
  PLUGIN_SYSTEM_ENABLE_ALL_PLUGINS_CONFIG_PATH,
} from './src/constants';
export { getExposedConfigKeys } from './src/create_browser_config';
export type { PluginDependencies } from './src/types';
export { PluginWrapper } from './src/plugin';
