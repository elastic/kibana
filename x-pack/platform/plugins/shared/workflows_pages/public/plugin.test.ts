/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { WorkflowsPagesPlugin } from './plugin';

const getReferrerPolicy = () =>
  document.head.querySelector<HTMLMetaElement>('meta[name="referrer"]')?.content;

describe('WorkflowsPagesPlugin', () => {
  afterEach(() => {
    document.head.innerHTML = '';
    window.history.replaceState(null, '', '/');
  });

  it('sends no referrer from a page URL, which holds the page secret', () => {
    window.history.replaceState(null, '', '/pages/wf-1/default/k/the-secret');
    const core = coreMock.createSetup();

    new WorkflowsPagesPlugin().setup(core);

    expect(getReferrerPolicy()).toBe('no-referrer');
    expect(core.http.anonymousPaths.register).toHaveBeenCalled();
  });

  it('keeps the referrer policy of other Kibana pages', () => {
    window.history.replaceState(null, '', '/app/home');
    const core = coreMock.createSetup();

    new WorkflowsPagesPlugin().setup(core);

    expect(getReferrerPolicy()).toBeUndefined();
  });
});
