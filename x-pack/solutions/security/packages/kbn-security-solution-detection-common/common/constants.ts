/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const DEFAULT_MAX_SIGNALS = 100 as const;
export const DEFAULT_INDICATOR_SOURCE_PATH = 'threat.indicator' as const;
export const DETECTION_ENGINE_URL = '/api/detection_engine' as const;
export const DETECTION_ENGINE_RULES_URL = `${DETECTION_ENGINE_URL}/rules` as const;
export const INTERNAL_DETECTION_ENGINE_URL = '/internal/detection_engine' as const;
