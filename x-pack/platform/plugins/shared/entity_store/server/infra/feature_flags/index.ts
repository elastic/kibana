/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient } from '@kbn/core/server';
import { FF_ENABLE_ENTITY_STORE_V2 } from '../../../common';

export {
  getLegacySecurityAssetsMigrationFlag,
  subscribeToLegacySecurityAssetsMigrationFlag,
} from './legacy_security_assets_migration';
export { isDualProcessEnabled, subscribeToDualProcessFlag } from './dual_process';
export {
  FeatureFlaggedEntityTypes,
  onlyGenerallyAvailableTypesEnabled,
  type IsEntityTypeEnabled,
} from './feature_flagged_entity_types';

export class FeatureFlags {
  constructor(private uiSettingsClient: IUiSettingsClient) {}

  public async isEntityStoreV2Enabled(): Promise<boolean> {
    return this.uiSettingsClient.get(FF_ENABLE_ENTITY_STORE_V2);
  }
}
