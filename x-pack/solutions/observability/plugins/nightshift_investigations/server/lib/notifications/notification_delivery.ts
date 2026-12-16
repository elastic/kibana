/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { JsonObject } from '@kbn/utility-types';
import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import type { EvidenceChart } from '@kbn/agentic-investigations-plugin/common';
import type { KibanaIsomerRuntime } from '@kbn/isomer-plugin/server';
import type { ProposalConfidence, ProposalImpact } from '@kbn/proposals-common';
import { investigationNotificationDestinationSchema } from '../../../common';
import type { InvestigationNotificationDestination, Severity } from '../../../common';
import { InvalidNotificationDestinationError } from '../../client/errors';
import type { NotificationPhase, NotificationOutcome } from './notification_routing';
import { slackNotificationHandler } from './slack_notification';

/** What a lifecycle message says about an investigation. */
export interface NotifiableInvestigation {
  investigation_id: string;
  title: string;
  severity?: Severity;
  summary?: string;
  /** The conclusion: what caused it. */
  verdict?: string;
  impact?: {
    summary?: string;
    entities?: ReadonlyArray<{ name: string }>;
    chart?: EvidenceChart;
  };
  hypotheses?: ReadonlyArray<{
    candidate: string;
    confidence: number;
    status: string;
    reason?: string;
  }>;
  /** Pending proposed actions; the message lists them in its details. */
  recommendations?: ReadonlyArray<{
    title: string;
    impact?: ProposalImpact;
    confidence?: ProposalConfidence;
  }>;
  error?: string;
}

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
  /** The message's blocks with each native chart replaced by its fallback, for a resend Slack refused. */
  withoutNativeBlocks?: JsonObject[];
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
  prepareDelivery: (context: NotificationDeliveryContext) => NotificationDelivery;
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
): NotificationDelivery => {
  const notificationDestination = investigationNotificationDestinationSchema.parse(
    context.notificationDestination
  );
  return getNotificationHandler(notificationDestination.type).prepareDelivery({
    ...context,
    notificationDestination,
  });
};
