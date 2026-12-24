/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalConnector } from '@kbn/evals';
import { ToolingLog } from '@kbn/tooling-log';
import { ALERTZERO_ENABLED_SETTING_ID } from '@kbn/alertzero-common';
import {
  FLEET_BULK_INSTALL_PATH,
  PREBUILT_RULES_INSTALLATION_REVIEW_PATH,
  PREBUILT_RULES_PACKAGE,
} from './constants';
import { prepareCoverageEnvironment } from './preflight';

const connector: EvalConnector = {
  type: 'inference_endpoint',
  id: 'connector',
  inferenceId: 'inference-id',
  name: 'Model under test',
  provider: 'elastic',
  taskType: 'chat_completion',
};

const options = {
  connector,
  esClient: { deleteByQuery: jest.fn().mockResolvedValue({ deleted: 0 }) },
  log: new ToolingLog(),
  expectedPrebuiltRuleIds: ['expected-rule'],
};

const catalogInstall = {
  items: [
    {
      name: PREBUILT_RULES_PACKAGE,
      version: '9.6.3',
      result: { status: 'installed' },
    },
  ],
};

const UI_SETTINGS_PATH = '/s/default/internal/kibana/settings';
const INFERENCE_SETTINGS_PATH = '/internal/search_inference_endpoints/settings';

const workflowYaml = (...stepIds: string[]) => ({
  yaml: `steps:\n${stepIds.map((stepId) => `  - name: ${stepId}\n`).join('')}`,
});

const mockPreflight = () =>
  jest.fn().mockResolvedValueOnce(workflowYaml('find_or_create_investigation', 'coverage_check'));

/** Preflight up to the settings: the workflow, the catalog install and the catalog lookup. */
const mockCatalogReady = () =>
  mockPreflight()
    .mockResolvedValueOnce(catalogInstall)
    .mockRejectedValueOnce({ status: 404 })
    .mockResolvedValueOnce({ rules: [{ name: 'Expected rule' }] });

describe('prepareCoverageEnvironment', () => {
  it('fails before any change if the workflow has no investigation step', async () => {
    const fetch = jest.fn().mockResolvedValueOnce(workflowYaml('investigation', 'coverage_check'));

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(
      'has no step find_or_create_investigation'
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails on a per-package error from a successful Fleet HTTP response', async () => {
    const fetch = mockPreflight().mockResolvedValueOnce({
      items: [
        {
          name: PREBUILT_RULES_PACKAGE,
          statusCode: 500,
          error: 'registry unavailable',
        },
      ],
    });

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(
      'registry unavailable'
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects a Fleet result without the catalog package', async () => {
    const fetch = mockPreflight().mockResolvedValueOnce({ items: [] });

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(
      'no install result'
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('fails preflight if an expected rule is missing from the catalog', async () => {
    const fetch = mockPreflight()
      .mockResolvedValueOnce(catalogInstall)
      .mockRejectedValueOnce({ status: 404 })
      .mockResolvedValueOnce({ rules: [] });

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(
      'catalog: expected-rule'
    );
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('checks the latest catalog before changing the settings, and restores them', async () => {
    const fetch = mockCatalogReady()
      .mockResolvedValueOnce({ settings: {} })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ data: { features: [] } })
      .mockResolvedValue({});

    const result = await prepareCoverageEnvironment({ ...options, fetch });
    expect(result.inferenceId).toBe('inference-id');
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      FLEET_BULK_INSTALL_PATH,
      expect.objectContaining({
        body: JSON.stringify({ packages: [PREBUILT_RULES_PACKAGE], force: false }),
      })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      PREBUILT_RULES_INSTALLATION_REVIEW_PATH,
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('expected-rule'),
      })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      6,
      UI_SETTINGS_PATH,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ changes: { [ALERTZERO_ENABLED_SETTING_ID]: true } }),
      })
    );

    fetch.mockClear();
    await result.cleanup();
    expect(fetch).toHaveBeenCalledWith(
      INFERENCE_SETTINGS_PATH,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ features: [] }),
      })
    );
    expect(fetch).toHaveBeenCalledWith(
      UI_SETTINGS_PATH,
      expect.objectContaining({
        body: JSON.stringify({ changes: { [ALERTZERO_ENABLED_SETTING_ID]: null } }),
      })
    );
  });

  it('restores the AlertZero setting if pinning the model fails', async () => {
    const fetch = mockCatalogReady()
      .mockResolvedValueOnce({ settings: { [ALERTZERO_ENABLED_SETTING_ID]: { userValue: false } } })
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('inference settings unavailable'))
      .mockResolvedValue({});

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(
      'inference settings unavailable'
    );
    expect(fetch).toHaveBeenLastCalledWith(
      UI_SETTINGS_PATH,
      expect.objectContaining({
        body: JSON.stringify({ changes: { [ALERTZERO_ENABLED_SETTING_ID]: false } }),
      })
    );
  });
});
