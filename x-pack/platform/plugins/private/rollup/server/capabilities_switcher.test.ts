/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { Capabilities } from '@kbn/core/server';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { registerRollupJobsCapabilitiesSwitcher } from './capabilities_switcher';

const ROLLUP_JOB: estypes.RollupGetJobsRollupJob = {
  config: {
    id: 'existing-job',
    cron: '0 0 0 ? * 7',
    groups: { date_histogram: { field: 'timestamp', fixed_interval: '1d' } },
    index_pattern: 'source-*',
    metrics: [],
    page_size: 1000,
    rollup_index: 'rollup-index',
    timeout: '20s',
  },
  stats: {
    documents_processed: 0,
    index_failures: 0,
    index_time_in_ms: 0,
    index_total: 0,
    pages_processed: 0,
    rollups_indexed: 0,
    search_failures: 0,
    search_time_in_ms: 0,
    search_total: 0,
    trigger_count: 0,
    processing_time_in_ms: 0,
    processing_total: 0,
  },
  status: { job_state: 'stopped' },
};

const buildCapabilities = (canManageRollupJobs: boolean): Capabilities => ({
  navLinks: {},
  catalogue: {},
  management: { data: { rollup_jobs: canManageRollupJobs } },
});

const setup = async () => {
  const coreSetup = coreMock.createSetup();
  registerRollupJobsCapabilitiesSwitcher(coreSetup, loggingSystemMock.createLogger());

  const [[switcher, options]] = coreSetup.capabilities.registerSwitcher.mock.calls;
  const coreStart = coreMock.createStart();
  const scopedClient = elasticsearchServiceMock.createScopedClusterClient();
  jest.mocked(coreStart.elasticsearch.client.asScoped).mockReturnValue(scopedClient);
  const { asCurrentUser } = scopedClient;
  coreSetup.getStartServices.mockResolvedValue([coreStart, {}, {}]);
  asCurrentUser.rollup.getJobs.mockResponse({ jobs: [] });

  const runSwitcher = (capabilities = buildCapabilities(true), useDefaultCapabilities = false) =>
    switcher(httpServerMock.createKibanaRequest(), capabilities, useDefaultCapabilities);

  return { options, rollup: asCurrentUser.rollup, runSwitcher };
};

describe('registerRollupJobsCapabilitiesSwitcher', () => {
  it('SHOULD only switch the rollup jobs management capability', async () => {
    const { options } = await setup();

    expect(options).toEqual({ capabilityPath: 'management.data.rollup_jobs' });
  });

  describe('WHEN the cluster has no rollup jobs', () => {
    it('SHOULD disable the rollup jobs management capability', async () => {
      const { rollup, runSwitcher } = await setup();

      await expect(runSwitcher()).resolves.toEqual({
        management: { data: { rollup_jobs: false } },
      });
      expect(rollup.getJobs).toHaveBeenCalledWith({ id: '_all' });
    });
  });

  describe('WHEN the cluster has rollup jobs', () => {
    it('SHOULD keep the capability unchanged', async () => {
      const { rollup, runSwitcher } = await setup();
      rollup.getJobs.mockResponse({ jobs: [ROLLUP_JOB] });

      await expect(runSwitcher()).resolves.toEqual({});
    });
  });

  describe('WHEN the rollup jobs cannot be listed', () => {
    it('SHOULD keep the capability unchanged', async () => {
      const { rollup, runSwitcher } = await setup();
      rollup.getJobs.mockRejectedValue(new Error('Request failed'));

      await expect(runSwitcher()).resolves.toEqual({});
    });
  });

  describe('WHEN the user cannot manage rollup jobs', () => {
    it('SHOULD not query Elasticsearch', async () => {
      const { rollup, runSwitcher } = await setup();

      await expect(runSwitcher(buildCapabilities(false))).resolves.toEqual({});
      expect(rollup.getJobs).not.toHaveBeenCalled();
    });
  });

  describe('WHEN default capabilities are requested', () => {
    it('SHOULD not query Elasticsearch', async () => {
      const { rollup, runSwitcher } = await setup();

      await expect(runSwitcher(buildCapabilities(true), true)).resolves.toEqual({});
      expect(rollup.getJobs).not.toHaveBeenCalled();
    });
  });
});
