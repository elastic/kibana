/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';

import {
  entity_analytics_asset_criticality_constants_ValidCriticalityLevels as ValidCriticalityLevels,
  type CriticalityLevelWithUnassigned,
} from '@kbn/security-solution-entity-analytics-common';
import { AssetCriticalityBadge } from '../../../../asset_criticality';

const isCriticalityLevel = (value: unknown): value is CriticalityLevelWithUnassigned =>
  ValidCriticalityLevels.some((level) => level === value);

export const CriticalityCell = memo(({ value }: { value: unknown }) => (
  <AssetCriticalityBadge criticalityLevel={isCriticalityLevel(value) ? value : 'unassigned'} />
));
CriticalityCell.displayName = 'CriticalityCell';
