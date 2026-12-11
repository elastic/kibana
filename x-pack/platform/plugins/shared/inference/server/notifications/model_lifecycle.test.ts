/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SEVERITY } from '@kbn/notification-center-plugin/common';
import type { SubmitNotificationResult } from '@kbn/notification-center-plugin/server';
import {
  ELASTIC_INFERENCE_SERVICE_MODELS_PATH,
  MODEL_LIFECYCLE_STATE,
  modelLifecycleCtaLink,
  submitModelLifecycleNotification,
  type ModelLifecycleSubmitter,
} from './model_lifecycle';

const createSubmitter = (
  status: SubmitNotificationResult['status'] = 'submitted'
): { submitter: ModelLifecycleSubmitter; submit: jest.Mock } => {
  const submit = jest.fn().mockResolvedValue({ status });
  return { submitter: { submit }, submit };
};

describe('model lifecycle notifications', () => {
  it('builds a models-page link for one search query', () => {
    expect(modelLifecycleCtaLink('gemini')).toBe(
      `${ELASTIC_INFERENCE_SERVICE_MODELS_PATH}?q=gemini`
    );
    expect(modelLifecycleCtaLink('gpt')).toBe(`${ELASTIC_INFERENCE_SERVICE_MODELS_PATH}?q=gpt`);
    expect(modelLifecycleCtaLink(' gpt 7 ')).toBe(
      `${ELASTIC_INFERENCE_SERVICE_MODELS_PATH}?q=gpt%207`
    );
  });

  it('rejects an empty search query and a link that cannot be stored', () => {
    expect(() => modelLifecycleCtaLink('   ')).toThrow('searchQuery must not be empty');
    expect(() => modelLifecycleCtaLink('q'.repeat(200))).toThrow('exceeds 200 characters');
  });

  it('submits each model with its own link', async () => {
    const { submitter, submit } = createSubmitter();

    await expect(submitModelLifecycleNotification(submitter, gemini)).resolves.toEqual({
      status: 'submitted',
    });
    await expect(submitModelLifecycleNotification(submitter, gpt)).resolves.toEqual({
      status: 'submitted',
    });

    expect(submit).toHaveBeenNthCalledWith(1, {
      entity: 'gemini-3.5-flash',
      state: 'deprecated',
      title: gemini.title,
      severity: SEVERITY.warning,
      cta: {
        link: '/app/management/modelManagement/elastic_inference_service?q=gemini',
        linkText: 'View model',
      },
      sender: { id: 'inference.lifecycle', name: 'Model lifecycle' },
    });
    expect(submit).toHaveBeenNthCalledWith(2, {
      entity: 'gpt-7.1',
      state: 'ga',
      title: gpt.title,
      severity: SEVERITY.info,
      cta: {
        link: '/app/management/modelManagement/elastic_inference_service?q=gpt',
        linkText: 'View model',
      },
      sender: { id: 'inference.lifecycle', name: 'Model lifecycle' },
    });
    expect(submit.mock.calls[0][0].cta.link).not.toBe(submit.mock.calls[1][0].cta.link);
  });

  it('keeps a caller-supplied severity, label, audience, and sender', async () => {
    const { submitter, submit } = createSubmitter();

    await submitModelLifecycleNotification(submitter, {
      ...gemini,
      severity: SEVERITY.critical,
      linkText: 'Review Gemini',
      profile_uid: ['u_abc'],
      space_ids: ['default'],
      sender: { id: 'catalog.sync', name: 'Model catalog' },
    });

    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: SEVERITY.critical,
        cta: expect.objectContaining({ linkText: 'Review Gemini' }),
        profile_uid: ['u_abc'],
        space_ids: ['default'],
        sender: { id: 'catalog.sync', name: 'Model catalog' },
      })
    );
  });

  it('forwards channels only when the caller sets them', async () => {
    const { submitter, submit } = createSubmitter();
    const model = {
      modelId: 'elser-v2',
      state: MODEL_LIFECYCLE_STATE.deprecated,
      title: 'ELSER v2 is deprecated',
    };
    const channels = [{ type: 'email' as const, profile_uid: ['u_abc'] }];

    await submitModelLifecycleNotification(submitter, model);
    await submitModelLifecycleNotification(submitter, { ...model, channels });

    expect(submit.mock.calls[0][0]).not.toHaveProperty('channels');
    expect(submit.mock.calls[1][0]).toEqual(expect.objectContaining({ channels }));
  });

  it('keeps an explicit call-to-action on that notification', async () => {
    const { submitter, submit } = createSubmitter();
    const cta = {
      link: '/app/management/data/inference_endpoints',
      linkText: 'Manage inference endpoints',
      locator: { id: 'SEARCH_INFERENCE_ENDPOINTS' },
    };

    await submitModelLifecycleNotification(submitter, {
      modelId: 'elser-v2',
      state: MODEL_LIFECYCLE_STATE.deprecated,
      title: 'ELSER v2 is deprecated',
      severity: SEVERITY.warning,
      cta,
    });

    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ entity: 'elser-v2', cta }));
  });

  it('omits the call-to-action when the notification has no destination', async () => {
    const { submitter, submit } = createSubmitter();

    await submitModelLifecycleNotification(submitter, {
      modelId: 'rerank-v1',
      state: MODEL_LIFECYCLE_STATE.preview,
      title: 'Reranking is available in preview',
    });

    expect(submit.mock.calls[0][0]).not.toHaveProperty('cta');
  });

  it('does not submit when Notification Center is disabled', async () => {
    await expect(submitModelLifecycleNotification(undefined, gpt)).resolves.toEqual({
      status: 'skipped_unavailable',
    });
  });

  it('returns the disabled status without rewriting it', async () => {
    const { submitter } = createSubmitter('skipped_disabled');

    await expect(submitModelLifecycleNotification(submitter, gpt)).resolves.toEqual({
      status: 'skipped_disabled',
    });
  });

  it('rejects an empty or colon-containing model id before submitting', async () => {
    const { submitter, submit } = createSubmitter();

    await expect(
      submitModelLifecycleNotification(submitter, { ...gpt, modelId: '  ' })
    ).rejects.toThrow('modelId must not be empty');
    await expect(
      submitModelLifecycleNotification(submitter, { ...gpt, modelId: 'gpt:7.1' })
    ).rejects.toThrow('must not contain ":"');
    expect(submit).not.toHaveBeenCalled();
  });
});
