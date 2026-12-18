/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import { killProcessStepCommonDefinition } from '../../../../../common/workflows/step_types/endpoint/response_actions/kill_process/kill_process_step_common';

export const killProcessStepDefinition = createPublicStepDefinition({
  ...killProcessStepCommonDefinition,
  icon: React.lazy(() =>
    import('@elastic/eui/es/components/icon/assets/error').then(({ icon }) => ({
      default: icon,
    }))
  ),
});
