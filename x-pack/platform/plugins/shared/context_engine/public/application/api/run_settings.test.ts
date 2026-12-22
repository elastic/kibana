/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { AI_INDEX_INTERNAL_API_VERSION } from '../../../common/constants';
import {
  dryRunRunSettings,
  getRunSettings,
  pauseRunSettings,
  putRunSettings,
  putRunSettingsWorkflow,
  resumeRunSettings,
} from './run_settings';

const base = '/internal/context_engine/ai_index/support/run_settings';

describe('run settings api', () => {
  const http = coreMock.createStart().http;

  beforeEach(() => {
    jest.clearAllMocks();
    http.get.mockResolvedValue({});
    http.put.mockResolvedValue({});
    http.post.mockResolvedValue({});
  });

  it('reads the run settings', async () => {
    await getRunSettings(http, { aiIndexId: 'support' });

    expect(http.get).toHaveBeenCalledWith(base, { version: AI_INDEX_INTERNAL_API_VERSION });
  });

  it('writes the budget and settings', async () => {
    await putRunSettings(http, { aiIndexId: 'support', body: { budget: 'heavy' } });

    expect(http.put).toHaveBeenCalledWith(base, {
      version: AI_INDEX_INTERNAL_API_VERSION,
      body: JSON.stringify({ budget: 'heavy' }),
    });
  });

  it('asks for a dry run in the query', async () => {
    await dryRunRunSettings(http, { aiIndexId: 'support', body: { budget: 'light' } });

    expect(http.put).toHaveBeenCalledWith(base, {
      version: AI_INDEX_INTERNAL_API_VERSION,
      query: { dry_run: true },
      body: JSON.stringify({ budget: 'light' }),
    });
  });

  it('pauses and resumes', async () => {
    await pauseRunSettings(http, { aiIndexId: 'support' });
    await resumeRunSettings(http, { aiIndexId: 'support' });

    expect(http.post).toHaveBeenNthCalledWith(1, `${base}/_pause`, {
      version: AI_INDEX_INTERNAL_API_VERSION,
    });
    expect(http.post).toHaveBeenNthCalledWith(2, `${base}/_resume`, {
      version: AI_INDEX_INTERNAL_API_VERSION,
    });
  });

  it('changes the schedule of one automation, encoding its id', async () => {
    await putRunSettingsWorkflow(http, {
      aiIndexId: 'support',
      workflowId: 'a/b',
      interval: '6h',
    });

    expect(http.put).toHaveBeenCalledWith(`${base}/workflows/a%2Fb`, {
      version: AI_INDEX_INTERNAL_API_VERSION,
      body: JSON.stringify({ interval: '6h' }),
    });
  });
});
