/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ToolingLog } from '@kbn/tooling-log';
import { exportTestConfigStatsByPipeline } from './export_test_config_stats';

describe('exportTestConfigStatsByPipeline', () => {
  let outputDir: string;
  const log = new ToolingLog();

  const statsRecord = {
    location: 'local',
    arch: 'stateful',
    domain: 'classic',
    path: 'plugin/config.ts',
    target_attributes: null,
    run_count: 10,
    avg_ms: 5000,
    max_ms: 9000,
    median_ms: 4500,
    p95_ms: 7000,
    p99_ms: 8000,
  };

  const esClientWithPipelines = (slugs: string[]) => {
    const esql = jest.fn(({ query }: { query: string }) => ({
      toRecords: jest.fn().mockResolvedValue({
        records: query.includes('STATS BY buildkite.pipeline.slug')
          ? slugs.map((slug) => ({ slug }))
          : [statsRecord],
      }),
    }));
    return { client: { helpers: { esql } } as never, esql };
  };

  const statsQueries = (esql: jest.Mock) =>
    esql.mock.calls
      .map(([{ query }]) => query as string)
      .filter((query) => !query.includes('STATS BY buildkite.pipeline.slug'));

  beforeEach(() => {
    outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-stats-export-'));
  });

  afterEach(() => {
    fs.rmSync(outputDir, { recursive: true, force: true });
  });

  it('writes one stats file per pipeline', async () => {
    const { client, esql } = esClientWithPipelines(['kibana-batch-testing', 'kibana-pull-request']);

    const exported = await exportTestConfigStatsByPipeline(client, {
      lookbackDays: 7,
      outputDir,
      log,
    });

    expect(exported).toEqual(['kibana-batch-testing', 'kibana-pull-request']);
    expect(fs.readdirSync(outputDir).sort()).toEqual([
      'kibana-batch-testing.json',
      'kibana-pull-request.json',
    ]);
    expect(statsQueries(esql)).toEqual([
      expect.stringContaining('buildkite.pipeline.slug == "kibana-batch-testing"'),
      expect.stringContaining('buildkite.pipeline.slug == "kibana-pull-request"'),
    ]);

    const written = JSON.parse(
      fs.readFileSync(path.join(outputDir, 'kibana-pull-request.json'), 'utf8')
    );
    expect(written.lookbackDays).toBe(7);
    expect(written.buildkite.pipeline.slug).toBe('kibana-pull-request');
    expect(written.lastUpdated).toEqual(expect.any(String));
    expect(written.configs).toHaveLength(1);
  });

  it('fails on partial results instead of publishing incomplete stats', async () => {
    const { client, esql } = esClientWithPipelines(['kibana-pull-request']);

    await exportTestConfigStatsByPipeline(client, { lookbackDays: 7, outputDir, log });

    expect(esql).toHaveBeenCalledTimes(2);
    for (const [params] of esql.mock.calls) {
      expect(params).toEqual(expect.objectContaining({ allow_partial_results: false }));
    }
  });

  it('aborts the whole export when a pipeline query fails', async () => {
    const shardFailure = new Error('search_phase_execution_exception: all shards failed');
    const esql = jest.fn(({ query }: { query: string }) => ({
      toRecords: query.includes('STATS BY buildkite.pipeline.slug')
        ? jest.fn().mockResolvedValue({
            records: [{ slug: 'kibana-batch-testing' }, { slug: 'kibana-pull-request' }],
          })
        : query.includes('"kibana-pull-request"')
          ? jest.fn().mockRejectedValue(shardFailure)
          : jest.fn().mockResolvedValue({ records: [statsRecord] }),
    }));

    await expect(
      exportTestConfigStatsByPipeline({ helpers: { esql } } as never, {
        lookbackDays: 7,
        outputDir,
        log,
      })
    ).rejects.toThrow(shardFailure);
  });

  it.each([0, 8, 1.5])('rejects a lookback of %p days before querying', async (lookbackDays) => {
    const { client, esql } = esClientWithPipelines(['kibana-pull-request']);

    await expect(
      exportTestConfigStatsByPipeline(client, { lookbackDays, outputDir, log })
    ).rejects.toThrow('lookbackDays must be a whole number from 1 to 7');
    expect(esql).not.toHaveBeenCalled();
  });

  it('skips pipeline slugs that are not safe to use as file names or query values', async () => {
    const { client, esql } = esClientWithPipelines(['../escape', 'a" OR 1==1', 'kibana-on-merge']);

    const exported = await exportTestConfigStatsByPipeline(client, {
      lookbackDays: 7,
      outputDir,
      log,
    });

    expect(exported).toEqual(['kibana-on-merge']);
    expect(fs.readdirSync(outputDir)).toEqual(['kibana-on-merge.json']);
    expect(statsQueries(esql)).toHaveLength(1);
  });

  it('fails without writing anything when no pipeline reported runs', async () => {
    const { client } = esClientWithPipelines([]);

    await expect(
      exportTestConfigStatsByPipeline(client, { lookbackDays: 7, outputDir, log })
    ).rejects.toThrow('No pipelines reported Scout runs in the past 7d');
    expect(fs.readdirSync(outputDir)).toEqual([]);
  });

  it('fails when only invalid pipeline slugs were reported', async () => {
    const { client } = esClientWithPipelines(['../escape']);

    await expect(
      exportTestConfigStatsByPipeline(client, { lookbackDays: 7, outputDir, log })
    ).rejects.toThrow('No pipelines reported Scout runs');
  });
});
