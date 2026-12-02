/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DASHBOARD_PANELS_UNSAVED_ID } from '../../services/dashboard_backup_service';

/** Identifies a dashboard, or the unsaved draft, in the client-side replay cache. */
export const getReplayCacheAssetId = (dashboardId = DASHBOARD_PANELS_UNSAVED_ID) =>
  `dashboard:${dashboardId}`;
