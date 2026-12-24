/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import { suspendProcessStepCommonDefinition } from '../../../../../common/workflows/step_types/endpoint/response_actions/suspend_process/suspend_process_step_common';

export const suspendProcessStepDefinition = createPublicStepDefinition({
  ...suspendProcessStepCommonDefinition,
  icon: React.lazy(() =>
    import('@elastic/eui/es/components/icon/assets/pause').then(({ icon }) => ({
      default: icon,
    }))
  ),
});
