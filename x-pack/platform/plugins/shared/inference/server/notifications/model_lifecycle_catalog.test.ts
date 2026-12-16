/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SEVERITY } from '@kbn/notification-center-plugin/common';
import {
  REGISTERED_MODEL_LIFECYCLE_NOTIFICATIONS,
  submitRegisteredModelLifecycleNotifications,
} from './model_lifecycle_catalog';
import type { ModelLifecycleSubmitter } from './model_lifecycle';

const inferenceEndpointsCta = {
  link: '/app/management/data/inference_endpoints',
  linkText: 'Manage inference endpoints',
  locator: { id: 'SEARCH_INFERENCE_ENDPOINTS' },
};

describe('registered model lifecycle notifications', () => {
  it('matches the distinct notifications stored in .kibana-notifications', () => {
    expect(REGISTERED_MODEL_LIFECYCLE_NOTIFICATIONS).toEqual([
      {
        modelId: 'gpt-7.1',
        state: 'ga',
        title: 'OpenAI GPT-7.1 is now available',
        severity: SEVERITY.info,
        searchQuery: 'gpt',
      },
      {
        modelId: 'gemini-3.5-flash',
        state: 'deprecated',
        title:
          'Google Gemini 3.5 Flash is no longer going to be supported after December 25, 2026.',
        severity: SEVERITY.warning,
        searchQuery: 'gemini',
      },
      {
        modelId: 'e5-small-multilingual',
        state: 'eol',
        title: 'e5-small-multilingual has reached end of life',
        severity: SEVERITY.critical,
        cta: inferenceEndpointsCta,
      },
      {
        modelId: 'elser-v2',
        state: 'deprecated',
        title: 'ELSER v2 is deprecated',
        severity: SEVERITY.warning,
        cta: inferenceEndpointsCta,
      },
      {
        modelId: 'rerank-v1',
        state: 'preview',
        title: 'Reranking is available in preview',
        severity: SEVERITY.info,
      },
      {
        modelId: 'my-openai-gpt4',
        state: 'deprecated',
        title: 'my-openai-gpt4 points at a deprecated provider model',
        severity: SEVERITY.error,
        cta: inferenceEndpointsCta,
      },
      {
        modelId: 'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier',
        state: 'deprecated',
        title:
          'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier is deprecated and scheduled for removal',
        severity: SEVERITY.warning,
      },
    ]);
  });

  it('submits each registered notification with its own destination', async () => {
    const submit = jest.fn().mockResolvedValue({ status: 'submitted' });
    const submitter: ModelLifecycleSubmitter = { submit };

    await expect(submitRegisteredModelLifecycleNotifications(submitter)).resolves.toEqual(
      REGISTERED_MODEL_LIFECYCLE_NOTIFICATIONS.map(() => ({ status: 'submitted' }))
    );

    const submitted = submit.mock.calls.map(([input]) => ({
      entity: input.entity,
      state: input.state,
      title: input.title,
      severity: input.severity,
      link: input.cta?.link,
    }));
    expect(submitted).toEqual([
      {
        entity: 'gpt-7.1',
        state: 'ga',
        title: 'OpenAI GPT-7.1 is now available',
        severity: 'info',
        link: '/app/management/modelManagement/elastic_inference_service?q=gpt',
      },
      {
        entity: 'gemini-3.5-flash',
        state: 'deprecated',
        title:
          'Google Gemini 3.5 Flash is no longer going to be supported after December 25, 2026.',
        severity: 'warning',
        link: '/app/management/modelManagement/elastic_inference_service?q=gemini',
      },
      {
        entity: 'e5-small-multilingual',
        state: 'eol',
        title: 'e5-small-multilingual has reached end of life',
        severity: 'critical',
        link: inferenceEndpointsCta.link,
      },
      {
        entity: 'elser-v2',
        state: 'deprecated',
        title: 'ELSER v2 is deprecated',
        severity: 'warning',
        link: inferenceEndpointsCta.link,
      },
      {
        entity: 'rerank-v1',
        state: 'preview',
        title: 'Reranking is available in preview',
        severity: 'info',
        link: undefined,
      },
      {
        entity: 'my-openai-gpt4',
        state: 'deprecated',
        title: 'my-openai-gpt4 points at a deprecated provider model',
        severity: 'error',
        link: inferenceEndpointsCta.link,
      },
      {
        entity: 'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier',
        state: 'deprecated',
        title:
          'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier is deprecated and scheduled for removal',
        severity: 'warning',
        link: undefined,
      },
    ]);
  });
});
