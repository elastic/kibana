/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { sendInvestigationNotifications } from '../lib/notifications/send_investigation_notifications';
import type { InvestigationNotificationDeps } from '../lib/notifications/send_investigation_notifications';
import {
  sendNotificationsStepCommonDefinition,
  sendNotificationsStepInputSchema,
} from '../../common/workflows/steps/send_notifications';

export const sendNotificationsStepDefinition = (deps: InvestigationNotificationDeps) =>
  createServerStepDefinition({
    ...sendNotificationsStepCommonDefinition,
    handler: async (context) => {
      const {
        investigation_id: investigationId,
        phase,
        reason,
      } = sendNotificationsStepInputSchema.parse(context.input);
      const output = await sendInvestigationNotifications(deps, context, {
        investigationId,
        phase,
        reason,
      });
      return { output };
    },
  });
