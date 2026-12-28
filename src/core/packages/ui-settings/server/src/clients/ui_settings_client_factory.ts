/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { UiSettingsServiceOptions } from '../types';
import { UiSettingsClient } from './ui_settings_client';
import { UiSettingsGlobalClient } from './ui_settings_global_client';

export class UiSettingsClientFactory {
  public static create = (options: UiSettingsServiceOptions) => {
    switch (options.type) {
      case 'config':
        return new UiSettingsClient(options);
      case 'config-global':
        return new UiSettingsGlobalClient(options);
      default:
        throw new Error('Unsupported client error');
    }
  };
}
