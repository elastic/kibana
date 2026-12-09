/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { METRIC_TYPES, BUCKET_TYPES } from '@kbn/data-plugin/common';

/** The internal route that replaces a by-reference legacy visualization panel when a dashboard loads. */
export const LEGACY_PANEL_REPLACEMENT_API_PATH =
  '/internal/visualizations/legacy_panel_replacement';

export const LEGACY_PANEL_REPLACEMENT_API_VERSION = '1';

export const SUPPORTED_AGGREGATIONS = [
  ...Object.values(METRIC_TYPES),
  ...Object.values(BUCKET_TYPES),
] as const;
