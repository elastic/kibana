/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { JsonObject } from '@kbn/utility-types';
import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import type { KibanaIsomerRuntime } from '@kbn/isomer-plugin/server';
import type { NotifiableInvestigation } from '@kbn/nightshift-isomer';
import { investigationNotificationDestinationSchema } from '../../../common';
import type { InvestigationNotificationDestination } from '../../../common';
import { InvalidNotificationDestinationError } from '../../client/errors';
import type { NotificationPhase, NotificationOutcome } from './notification_routing';
import { slackNotificationHandler } from './slack_notification';

export type { NotifiableInvestigation } from '@kbn/nightshift-isomer';

export interface NotificationExecution {
  actionId: string;
  signal?: AbortSignal;
  params: JsonObject;
}

export type ExecuteConnector = (
  execution: NotificationExecution
) => Promise<ActionTypeExecutorResult<unknown>>;

export interface NotificationDelivery {
  params: JsonObject;
  /** The same message without blocks the destination may refuse, when it has any. */
  fallbackParams?: JsonObject;
  getOutcome: (response: ActionTypeExecutorResult<unknown>) => NotificationOutcome;
}

export interface NotificationDeliveryContext {
  notificationDestination: InvestigationNotificationDestination;
  investigation: NotifiableInvestigation;
  url: string;
  phase: NotificationPhase;
  reason?: string;
  /** A message this run already posted, which the delivery edits instead of posting a new one. */
  messageTs?: string;
  runtime: KibanaIsomerRuntime;
}

export interface NotificationHandler {
  validateParams: (params: JsonObject) => void;
  prepareDelivery: (context: NotificationDeliveryContext) => Promise<NotificationDelivery>;
}

const getNotificationHandler = (type: string): NotificationHandler => {
  if (type === 'slack') {
    return slackNotificationHandler;
  }
  throw new InvalidNotificationDestinationError(
    i18n.translate('xpack.nightshiftInvestigations.notifications.unsupportedType', {
      defaultMessage: 'Unsupported notification type "{type}"',
      values: { type },
    })
  );
};

/** Validates supported notification types and their destination params at investigation input boundaries. */
export const validateNotificationDestination = (
  notificationDestination: InvestigationNotificationDestination
): void => {
  const destination = investigationNotificationDestinationSchema.parse(notificationDestination);
  getNotificationHandler(destination.type).validateParams(destination.params);
};

/** Prepares connector parameters and delivery confirmation using the selected notification handler. */
export const prepareNotificationDelivery = (
  context: NotificationDeliveryContext
): Promise<NotificationDelivery> => {
  const notificationDestination = investigationNotificationDestinationSchema.parse(
    context.notificationDestination
  );
  return getNotificationHandler(notificationDestination.type).prepareDelivery({
    ...context,
    notificationDestination,
  });
};
