/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Frozen as part of the Dashboard REST API (`panels[].type`). */
export const VEGA_EMBEDDABLE_TYPE = 'vega';

/** Legacy Visualize vis type name, stored as `savedVis.type` in legacy Vega visualizations. */
export const VEGA_VIS_NAME = 'vega';

/** The most filters a library item or a panel can store. */
export const VEGA_MAX_FILTERS = 100;

/** The longest spec a library item or a panel can store. */
export const VEGA_MAX_SPEC_LENGTH = 1_000_000;
