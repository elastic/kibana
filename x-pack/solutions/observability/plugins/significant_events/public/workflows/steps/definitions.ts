/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicStepDefinition } from '@kbn/workflows-extensions/public';
import { classifyDetectionsPublicStepDefinition } from './classify_detections';
import { resolveModelPublicStepDefinition } from './resolve_model';
import { resolveWrittenDetectionsPublicStepDefinition } from './resolve_written_detections';

/** Every Significant Events workflow step, as the server registers them. */
export const significantEventsStepDefinitions: readonly PublicStepDefinition[] = [
  resolveModelPublicStepDefinition,
  classifyDetectionsPublicStepDefinition,
  resolveWrittenDetectionsPublicStepDefinition,
];
