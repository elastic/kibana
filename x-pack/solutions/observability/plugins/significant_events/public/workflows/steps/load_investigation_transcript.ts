/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import {
  loadInvestigationTranscriptStepCommonDefinition,
} from '../../../common/workflows/steps/load_investigation_transcript';
import { significantEventsIcon } from './significant_events_icon';

export const loadInvestigationTranscriptPublicStepDefinition = createPublicStepDefinition({
  ...loadInvestigationTranscriptStepCommonDefinition,
  icon: significantEventsIcon,
});
