/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createPublicStepDefinition,
  type PublicStepDefinition,
} from '@kbn/workflows-extensions/public';
import { packageReportStepCommonDefinition } from '../../../common/workers/continuous_threat_hunt/package_report';
import { AlertZeroStepIcon } from '../../step_types/alertzero_step_icon';

export const continuousThreatHuntPublicStepDefinitions: readonly PublicStepDefinition[] = [
  createPublicStepDefinition({
    ...packageReportStepCommonDefinition,
    icon: AlertZeroStepIcon,
  }),
];
