/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IconType } from '@elastic/eui';

/**
 * Release stage of a visualization type
 */
export type VisualizationStage = 'experimental' | 'beta' | 'production';

/**
 * Represents a visualization item in the listing table
 */
export interface VisualizationListItem {
  /** Optional error message if the visualization failed to load */
  error?: string;
  /** Icon of the visualization type: an EUI icon name or an icon component */
  icon?: IconType;
  /** Image URL for custom visualization type icons */
  image?: string;
  /** Release stage of the visualization type */
  stage?: VisualizationStage;
  /** Shows a "Legacy" badge next to the type */
  isLegacy?: boolean;
  /** Display name of the visualization type */
  typeTitle?: string;
}
