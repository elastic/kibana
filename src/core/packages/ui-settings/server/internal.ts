/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { uiSettingsConfig } from './src/ui_settings_config';
export { UiSettingsService } from './src/ui_settings_service';
export { CoreUiSettingsRouteHandlerContext } from './src/ui_settings_route_handler_context';
export { UiSettingsClient, UiSettingsGlobalClient } from './src/clients';
export type {
  InternalUiSettingsServicePreboot,
  InternalUiSettingsServiceSetup,
  InternalUiSettingsServiceStart,
  UiSettingsServiceOptions,
} from './src/types';

// only exported for integration tests
export { createOrUpgradeSavedConfig } from './src/create_or_upgrade_saved_config';
