/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Feature flag that gates every part of the exemplars feature. */
export const EXEMPLARS_FEATURE_FLAG = 'observability.metricsExemplarsEnabled';

/** Id that exemplars overlay is registered and referenced under. */
export const EXEMPLARS_OVERLAY_PROVIDER_ID = 'metricsExemplars.exemplars';

/** Solutions exemplars are drawn in. Limited to Observability for now. */
export const EXEMPLARS_SOLUTION_IDS: string[] = ['oblt'];
