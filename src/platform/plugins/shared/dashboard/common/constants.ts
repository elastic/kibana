/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DASHBOARD_GRID_COLUMN_COUNT } from '@kbn/dashboard-constants';

/** The base API path for public dashboard endpoints. */
export const DASHBOARD_API_PATH = '/api/dashboards';
export const DASHBOARD_API_VERSION = '2023-10-31';

/** Change history actions the UI treats specially. */
export const DASHBOARD_UNSAVED_CHANGES_ACTION = 'dashboard_unsaved_changes';
export const DASHBOARD_DELETE_ACTION = 'dashboard_delete';

/** The base API path for internal dashboard endpoints. */
export const DASHBOARD_INTERNAL_API_PATH = '/internal/dashboards';
export const DASHBOARD_APP_API_PATH = `${DASHBOARD_INTERNAL_API_PATH}/app`;
export const DASHBOARD_APP_API_VERSION = '1';

export const DASHBOARD_SAVED_OBJECT_TYPE = 'dashboard';

export const DEFAULT_PANEL_WIDTH = DASHBOARD_GRID_COLUMN_COUNT / 2;
export const DEFAULT_PANEL_HEIGHT = 15;

export const DEFAULT_DASHBOARD_OPTIONS = {
  auto_apply_filters: true,
  hide_panel_borders: false,
  hide_panel_titles: false,
  sync_colors: false,
  sync_cursor: true,
  sync_tooltips: false,
  use_margins: true,
} as const;

export const DASHBOARD_CHANGE_HISTORY_API_PATH = '/internal/dashboard/change_history' as const;

/**
 * Feature flag gating export and import with referenced objects: the `_export` and `_import`
 * routes, which return 404 while it's off, and their UI entries. Off by default.
 */
export const EXPORT_REFERENCED_OBJECTS_ENABLED_FLAG = 'dashboard.exportReferencedObjectsEnabled';
