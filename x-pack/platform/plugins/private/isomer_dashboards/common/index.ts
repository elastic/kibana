/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const API_BASE = '/internal/isomer_dashboards';
/** The HTML view is a page a browser opens, so it's an HTTP resource rather than an internal API. */
export const VIEW_BASE = '/isomer_dashboards';

/**
 * The page a dashboard draws on, in CSS pixels: the charts pack's. A `grid` on `snapshot` sizes its panels' charts
 * for that page whatever width it is drawn at.
 */
export const PAGE_WIDTH = 960;
