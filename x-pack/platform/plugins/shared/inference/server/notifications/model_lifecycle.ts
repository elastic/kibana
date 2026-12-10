/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { NOTIFICATION_TYPES, SEVERITY } from '@kbn/notification-center-plugin/common';
import type {
  Cta,
  NotificationChannel,
  NotificationSender,
  NotificationSubmitInput,
  Severity,
} from '@kbn/notification-center-plugin/common';
import type { SubmitNotificationResult } from '@kbn/notification-center-plugin/server';

/**
 * Lifecycle states a model notification can announce. Each state is part of the
 * notification id, so a later change (deprecated → end-of-life) is a new notification.
 */
export const MODEL_LIFECYCLE_STATE = {
  eol: 'eol',
  deprecated: 'deprecated',
  preview: 'preview',
  ga: 'ga',
} as const;

export type ModelLifecycleState =
  (typeof MODEL_LIFECYCLE_STATE)[keyof typeof MODEL_LIFECYCLE_STATE];

/** Elastic Inference Service models page. `q` is the content-list search query. */
export const ELASTIC_INFERENCE_SERVICE_MODELS_PATH =
  '/app/management/modelManagement/elastic_inference_service';

const MAX_CTA_LINK_LENGTH = 200;
const MODEL_LIFECYCLE_SENDER_ID = 'inference.lifecycle';

export interface ModelLifecycleNotificationInput {
  /** Stable model id. Must not contain `:`. */
  modelId: string;
  state: ModelLifecycleState;
  title: string;
  /**
   * Search text for this notification only. Choosing the notification opens the
   * models page filtered by this query. Omit when `cta` is set, or when the
   * notification has no destination.
   */
  searchQuery?: string;
  /** Destination stored on this notification. Used instead of `searchQuery` when set. */
  cta?: Cta;
  severity?: Severity;
  /** Action label used with `searchQuery`. Defaults to "View model". */
  linkText?: string;
  profile_uid?: string[];
  space_ids?: string[];
  sender?: NotificationSender;
  /**
   * Extra delivery channels, e.g. `{ type: 'email', profile_uid: [...] }`. Sent once, when this
   * notification id is first created. Omit for in-app only.
   */
  channels?: NotificationChannel[];
}

export interface ModelLifecycleNotificationResult {
  status: SubmitNotificationResult['status'] | 'skipped_unavailable';
}

/** Submitter bound to the inference model-status notification type. */
export interface ModelLifecycleSubmitter {
  submit: (
    input: NotificationSubmitInput<'inference', 'modelStatus'>
  ) => Promise<SubmitNotificationResult>;
}

const severityForState = (state: ModelLifecycleState): Severity => {
  switch (state) {
    case MODEL_LIFECYCLE_STATE.eol:
      return SEVERITY.error;
    case MODEL_LIFECYCLE_STATE.deprecated:
      return SEVERITY.warning;
    case MODEL_LIFECYCLE_STATE.preview:
    case MODEL_LIFECYCLE_STATE.ga:
      return SEVERITY.info;
  }
};

const viewModelLinkText = (): string =>
  i18n.translate('xpack.inference.modelLifecycle.viewModelLinkText', {
    defaultMessage: 'View model',
  });

const senderName = (): string =>
  i18n.translate('xpack.inference.modelLifecycle.senderName', {
    defaultMessage: 'Model lifecycle',
  });

/** Internal path for one model notification. The query is specific to that notification. */
export const modelLifecycleCtaLink = (searchQuery: string): string => {
  const query = searchQuery.trim();
  if (!query) {
    throw new Error('Model lifecycle notification searchQuery must not be empty');
  }
  const link = `${ELASTIC_INFERENCE_SERVICE_MODELS_PATH}?q=${encodeURIComponent(query)}`;
  if (link.length > MAX_CTA_LINK_LENGTH) {
    throw new Error('Model lifecycle notification link exceeds 200 characters');
  }
  return link;
};

/**
 * Submit one model lifecycle notification. Each call stores its own link, so the
 * bell opens that notification's model search and no other.
 * Returns `skipped_unavailable` when Notification Center is disabled.
 */
export const submitModelLifecycleNotification = async (
  submitter: ModelLifecycleSubmitter | undefined,
  input: ModelLifecycleNotificationInput
): Promise<ModelLifecycleNotificationResult> => {
  if (!submitter) {
    return { status: 'skipped_unavailable' };
  }

  const modelId = input.modelId.trim();
  if (!modelId) {
    throw new Error('Model lifecycle notification modelId must not be empty');
  }
  if (modelId.includes(':')) {
    throw new Error('Model lifecycle notification modelId must not contain ":"');
  }

  const {
    title,
    state,
    severity,
    linkText,
    profile_uid: profileUid,
    space_ids: spaceIds,
    sender,
    channels,
  } = input;
  const cta =
    input.cta ??
    (input.searchQuery
      ? {
          link: modelLifecycleCtaLink(input.searchQuery),
          linkText: linkText ?? viewModelLinkText(),
        }
      : undefined);

  return submitter.submit({
    entity: modelId,
    state,
    title,
    severity: severity ?? severityForState(state),
    ...(cta && { cta }),
    sender: sender ?? { id: MODEL_LIFECYCLE_SENDER_ID, name: senderName() },
    ...(profileUid && { profile_uid: profileUid }),
    ...(spaceIds && { space_ids: spaceIds }),
    ...(channels && { channels }),
  });
};

/** Registry ref for the model lifecycle notification type. */
export const MODEL_LIFECYCLE_NOTIFICATION_TYPE = NOTIFICATION_TYPES.inference.modelStatus;
