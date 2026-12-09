/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import { resolveModelStepCommonDefinition } from '../../../common/workflows/steps/resolve_model';
import { significantEventsIcon } from './significant_events_icon';

export const resolveModelPublicStepDefinition = createPublicStepDefinition({
  ...resolveModelStepCommonDefinition,
  icon: significantEventsIcon,
});
