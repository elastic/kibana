/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { releaseEvalSandbox } from './release_sandbox';

describe('releaseEvalSandbox', () => {
  it('skips when no session id was produced', async () => {
    const fetch = jest.fn() as unknown as HttpHandler;
    await releaseEvalSandbox(fetch, undefined);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts to the internal sandbox finish endpoint with reason=eval', async () => {
    const fetch = jest.fn().mockResolvedValue({ released: true }) as unknown as HttpHandler;
    await releaseEvalSandbox(fetch, 'conv/with-slash');
    expect(fetch).toHaveBeenCalledWith(
      '/internal/nightshift/sandbox/sessions/conv%2Fwith-slash/_finish',
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'eval' }),
      }
    );
  });

  it('swallows teardown errors so eval results are never altered', async () => {
    const fetch = jest.fn().mockRejectedValue(new Error('network error')) as unknown as HttpHandler;
    await expect(releaseEvalSandbox(fetch, 'conv-1')).resolves.toBeUndefined();
  });
});
