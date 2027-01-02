/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import { bulkCreateAlertNotesStepCommonDefinition } from '../../../../common/workflows/step_types/bulk_create_alert_notes_step/bulk_create_alert_notes_step_common';

export const bulkCreateAlertNotesStepDefinition = createPublicStepDefinition({
  ...bulkCreateAlertNotesStepCommonDefinition,
  icon: React.lazy(() =>
    import('@elastic/eui/es/components/icon/assets/app_security').then(({ icon }) => ({
      default: icon,
    }))
  ),
});
