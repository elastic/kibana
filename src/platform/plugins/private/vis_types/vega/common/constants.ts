/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ON_APPLY_FILTER, ON_OPEN_PANEL_MENU } from '@kbn/ui-actions-plugin/common/trigger_ids';

export const VEGA_SAVED_OBJECT_TYPE = 'vega';

export const VEGA_API_PATH = '/api/vega';

export const VEGA_API_VERSION = '2023-10-31';

/** The internal route that returns a legacy Vega visualization's content, converted for a `vega` panel. */
export const VEGA_LEGACY_VISUALIZATION_API_PATH = '/internal/vega/legacy_visualization';

export const VEGA_LEGACY_VISUALIZATION_API_VERSION = '1';

/** Replaces legacy Vega panels on dashboards with `vega` panels, and lists legacy Vega visualizations under the Vega type. */
export const LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG = 'vega.legacyPanelReplacement';
export const LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT = false;

export const VEGA_SUPPORTED_TRIGGERS = [ON_APPLY_FILTER, ON_OPEN_PANEL_MENU];
