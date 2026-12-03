/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalConnector } from '@kbn/evals';
import { ToolingLog } from '@kbn/tooling-log';
import {
  FLEET_BULK_INSTALL_PATH,
  PREBUILT_RULES_INSTALLATION_REVIEW_PATH,
  PREBUILT_RULES_PACKAGE,
  PREBUILT_RULES_PACKAGE_VERSION,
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
      version: PREBUILT_RULES_PACKAGE_VERSION,
      result: { status: 'installed' },
    },
  ],
};

const workflowYaml = (...stepIds: string[]) => ({
  yaml: `steps:\n${stepIds.map((stepId) => `  - name: ${stepId}\n`).join('')}`,
});

const mockPreflight = () =>
  jest
    .fn()
    .mockResolvedValueOnce(workflowYaml('find_or_create_investigation', 'coverage_check'));

describe('prepareCoverageEnvironment', () => {
  it('fails before any change if the workflow has no investigation step', async () => {
    const fetch = jest.fn().mockResolvedValueOnce(workflowYaml('investigation', 'coverage_check'));

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(
      'none of the investigation steps find_or_create_investigation, create_investigation'
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('accepts the create_investigation step of older branches', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(workflowYaml('create_investigation', 'coverage_check'))
      .mockResolvedValueOnce({ items: [] });

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(
      'no install result'
    );
    expect(fetch).toHaveBeenCalledTimes(2);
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

  it.each([
    [{ items: [] }, 'no install result'],
    [{ items: [{ name: PREBUILT_RULES_PACKAGE, version: '10.0.0' }] }, 'Fleet reports 10.0.0'],
  ])('rejects an unexpected Fleet result %j', async (reply, error) => {
    const fetch = mockPreflight().mockResolvedValueOnce(reply);

    await expect(prepareCoverageEnvironment({ ...options, fetch })).rejects.toThrow(error);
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

  it('checks the pinned catalog before changing the inference setting', async () => {
    const fetch = mockPreflight()
      .mockResolvedValueOnce(catalogInstall)
      .mockRejectedValueOnce({ status: 404 })
      .mockResolvedValueOnce({ rules: [{ name: 'Expected rule' }] })
      .mockResolvedValueOnce({ data: { features: [] } })
      .mockResolvedValue({});

    const result = await prepareCoverageEnvironment({ ...options, fetch });
    expect(result.inferenceId).toBe('inference-id');
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      FLEET_BULK_INSTALL_PATH,
      expect.objectContaining({
        body: JSON.stringify({
          packages: [
            {
              name: PREBUILT_RULES_PACKAGE,
              version: PREBUILT_RULES_PACKAGE_VERSION,
            },
          ],
          force: false,
          allow_outdated_version: true,
        }),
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
    await result.cleanup();
    expect(fetch).toHaveBeenLastCalledWith(
      '/internal/search_inference_endpoints/settings',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ features: [] }),
      })
    );
  });
});
