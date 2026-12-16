/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProductFeatureKeyType } from '@kbn/security-solution-features/keys';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';

import type { SecurityManagedDashboard } from '../../../../common/managed_dashboards';
import type { ManagedAssetTemplate } from '../install_managed_assets';
import { buildDetectionResponseDashboard } from './detection_response';
import { buildOverviewDashboard } from './overview';

export interface ManagedDashboardDefinition {
  dashboard: SecurityManagedDashboard;
  /** The dashboard is only installed where this product feature is enabled. */
  productFeatureKey: ProductFeatureKeyType;
  build: () => ManagedAssetTemplate;
}

/**
 * The `[Elastic Security]` dashboards that replace the Security Views. Both need alerts, so they
 * are installed in the Security Essentials and Complete tiers, but not in AI for the SOC.
 */
export const SECURITY_MANAGED_DASHBOARDS: readonly ManagedDashboardDefinition[] = [
  {
    dashboard: 'detectionResponse',
    productFeatureKey: ProductFeatureSecurityKey.detections,
    build: buildDetectionResponseDashboard,
  },
  {
    dashboard: 'overview',
    productFeatureKey: ProductFeatureSecurityKey.detections,
    build: buildOverviewDashboard,
  },
];
