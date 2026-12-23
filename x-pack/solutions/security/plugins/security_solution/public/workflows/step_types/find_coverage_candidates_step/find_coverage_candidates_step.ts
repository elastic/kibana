/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import { findCoverageCandidatesStepCommonDefinition } from '../../../../common/workflows/step_types/find_coverage_candidates_step/find_coverage_candidates_step_common';

export const findCoverageCandidatesStepDefinition = createPublicStepDefinition({
  ...findCoverageCandidatesStepCommonDefinition,
  icon: React.lazy(() =>
    import('@elastic/eui/es/components/icon/assets/magnify').then(({ icon }) => ({
      default: icon,
    }))
  ),
});
