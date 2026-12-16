/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SEVERITY } from '@kbn/notification-center-plugin/common';
import type { Cta } from '@kbn/notification-center-plugin/common';
import {
  MODEL_LIFECYCLE_STATE,
  submitModelLifecycleNotification,
  type ModelLifecycleNotificationInput,
  type ModelLifecycleNotificationResult,
  type ModelLifecycleSubmitter,
} from './model_lifecycle';

const inferenceEndpointsCta: Cta = {
  link: '/app/management/data/inference_endpoints',
  linkText: 'Manage inference endpoints',
  locator: { id: 'SEARCH_INFERENCE_ENDPOINTS' },
};

/**
 * Model lifecycle notifications read from `.kibana-notifications`.
 * One entry per `notification_id`. An older copy of `elser-v2` is omitted because
 * the list route collapses that id onto the newest document.
 */
export const REGISTERED_MODEL_LIFECYCLE_NOTIFICATIONS: readonly ModelLifecycleNotificationInput[] =
  [
    {
      modelId: 'gpt-7.1',
      state: MODEL_LIFECYCLE_STATE.ga,
      title: 'OpenAI GPT-7.1 is now available',
      severity: SEVERITY.info,
      searchQuery: 'gpt',
    },
    {
      modelId: 'gemini-3.5-flash',
      state: MODEL_LIFECYCLE_STATE.deprecated,
      title: 'Google Gemini 3.5 Flash is no longer going to be supported after December 25, 2026.',
      severity: SEVERITY.warning,
      searchQuery: 'gemini',
    },
    {
      modelId: 'e5-small-multilingual',
      state: MODEL_LIFECYCLE_STATE.eol,
      title: 'e5-small-multilingual has reached end of life',
      severity: SEVERITY.critical,
      cta: inferenceEndpointsCta,
    },
    {
      modelId: 'elser-v2',
      state: MODEL_LIFECYCLE_STATE.deprecated,
      title: 'ELSER v2 is deprecated',
      severity: SEVERITY.warning,
      cta: inferenceEndpointsCta,
    },
    {
      modelId: 'rerank-v1',
      state: MODEL_LIFECYCLE_STATE.preview,
      title: 'Reranking is available in preview',
      severity: SEVERITY.info,
    },
    {
      modelId: 'my-openai-gpt4',
      state: MODEL_LIFECYCLE_STATE.deprecated,
      title: 'my-openai-gpt4 points at a deprecated provider model',
      severity: SEVERITY.error,
      cta: inferenceEndpointsCta,
    },
    {
      modelId: 'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier',
      state: MODEL_LIFECYCLE_STATE.deprecated,
      title:
        'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier is deprecated and scheduled for removal',
      severity: SEVERITY.warning,
    },
  ];

/** Submit the model lifecycle notifications registered from `.kibana-notifications`. */
export const submitRegisteredModelLifecycleNotifications = (
  submitter: ModelLifecycleSubmitter | undefined
): Promise<ModelLifecycleNotificationResult[]> =>
  Promise.all(
    REGISTERED_MODEL_LIFECYCLE_NOTIFICATIONS.map((notification) =>
      submitModelLifecycleNotification(submitter, notification)
    )
  );
