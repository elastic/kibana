/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexDreamingConfig } from './dreaming';
import { isDreamingOn } from './dreaming';

export const MEMORY_KI_TYPES = ['memory.session', 'memory.session_fact'] as const;

/**
 * Whether an AI index takes memories while the global memory setting is on: when it is not managed
 * and its dreaming is turned on.
 */
export const takesMemories = ({
  managed,
  dreaming,
}: {
  managed: boolean;
  dreaming?: AiIndexDreamingConfig;
}): boolean => !managed && isDreamingOn(dreaming);
