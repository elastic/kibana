/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import { draftDetectionRuleStepCommonDefinition } from '../../../../common/workflows/step_types/draft_detection_rule_step/draft_detection_rule_step_common';

export const draftDetectionRuleStepDefinition = createPublicStepDefinition({
  ...draftDetectionRuleStepCommonDefinition,
  icon: React.lazy(() =>
    import('@elastic/eui/es/components/icon/assets/sparkles').then(({ icon }) => ({
      default: icon,
    }))
  ),
});
