/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import {
  detectionsLearningEnabledStepCommonDefinition,
} from '../../../common/workflows/steps/detections_learning_enabled';
import { significantEventsIcon } from './significant_events_icon';

export const detectionsLearningEnabledPublicStepDefinition = createPublicStepDefinition({
  ...detectionsLearningEnabledStepCommonDefinition,
  icon: significantEventsIcon,
});
