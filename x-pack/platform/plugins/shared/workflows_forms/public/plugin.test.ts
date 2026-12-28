/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { WorkflowsFormsPlugin } from './plugin';

const getReferrerPolicy = () =>
  document.head.querySelector<HTMLMetaElement>('meta[name="referrer"]')?.content;

describe('WorkflowsFormsPlugin', () => {
  afterEach(() => {
    document.head.innerHTML = '';
    window.history.replaceState(null, '', '/');
  });

  it('sends no referrer from a form URL, which holds the form secret', () => {
    window.history.replaceState(null, '', '/forms/the-form-link-id');
    const core = coreMock.createSetup();

    new WorkflowsFormsPlugin().setup(core);

    expect(getReferrerPolicy()).toBe('no-referrer');
    expect(core.http.anonymousPaths.register).toHaveBeenCalled();
  });

  it('sends no referrer from a resume form URL, which holds the resume token', () => {
    window.history.replaceState(null, '', '/forms/resume/exec-1/step-1?token=secret');
    const core = coreMock.createSetup();

    new WorkflowsFormsPlugin().setup(core);

    expect(getReferrerPolicy()).toBe('no-referrer');
    expect(core.http.anonymousPaths.register).toHaveBeenCalledWith('/forms/resume/exec-1/step-1');
  });

  it('keeps the referrer policy of other Kibana forms', () => {
    window.history.replaceState(null, '', '/app/home');
    const core = coreMock.createSetup();

    new WorkflowsFormsPlugin().setup(core);

    expect(getReferrerPolicy()).toBeUndefined();
  });
});
