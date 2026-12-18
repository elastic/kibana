/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IngestPipeline,
  IngestProcessorContainer,
} from '@elastic/elasticsearch/lib/api/types';
import { errors as EsErrors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { getSLIIndexNamePrefix, SLI_ROUTING_PIPELINE_NAME } from '../../../../common/constants';
import { getSLIRoutingProcessors } from '../../../assets/ingest_templates/sli_routing_pipeline_template';
import {
  migrateSliPipelines,
  patchSliPipeline,
  selectMigrationCandidate,
} from './migrate_sli_pipelines';

const NOW = new Date('2026-12-10T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

const ID_PROCESSOR: IngestProcessorContainer = { set: { field: '_id', value: '{{{_id}}}-x-1' } };
const CUSTOM_PROCESSOR: IngestProcessorContainer = {
  pipeline: { ignore_missing_pipeline: true, ignore_failure: true, name: 'slo-x@custom' },
};

const sliPipeline = (
  version: unknown,
  prefix = typeof version === 'number' ? getSLIIndexNamePrefix(version) : 'irrelevant',
  rounding = version === 3.6 ? 'd' : 'M'
): IngestPipeline => ({
  description: 'Ingest pipeline for SLO rollup data',
  processors: [
    ID_PROCESSOR,
    {
      date_index_name: {
        field: '@timestamp',
        index_name_prefix: prefix,
        date_rounding: rounding,
        date_formats: ['UNIX_MS', 'ISO8601', "yyyy-MM-dd'T'HH:mm:ss.SSSXX"],
      },
    },
    CUSTOM_PROCESSOR,
  ],
  _meta: { description: 'Ingest pipeline for SLO rollup data', version, managed: true },
  created_date_millis: 1763000000000,
  modified_date_millis: 1763000000000,
});

const routedPipeline = (version: number): IngestPipeline => ({
  processors: [ID_PROCESSOR, ...getSLIRoutingProcessors(version), CUSTOM_PROCESSOR],
  _meta: { version, managed: true },
});

describe('selectMigrationCandidate', () => {
  it.each([3.6, 3.5, 3.2, 3])('selects a v%s pipeline writing with its own prefix', (version) => {
    expect(selectMigrationCandidate(sliPipeline(version))).toEqual({
      type: 'candidate',
      version,
      processorIndex: 1,
    });
  });

  it('reports a pipeline whose prefix does not match its version', () => {
    expect(selectMigrationCandidate(sliPipeline(3.6, '.custom-prefix.'))).toEqual({
      type: 'mismatch',
      version: 3.6,
      field: 'index_name_prefix',
      value: '.custom-prefix.',
    });
  });

  it.each([
    [3.6, 'M'],
    [3.5, 'd'],
  ])(
    'reports a v%s pipeline whose rounding [%s] does not match its version',
    (version, rounding) => {
      expect(
        selectMigrationCandidate(sliPipeline(version, getSLIIndexNamePrefix(version), rounding))
      ).toEqual({ type: 'mismatch', version, field: 'date_rounding', value: rounding });
    }
  );

  it.each([
    ['an already routed pipeline', routedPipeline(3.6)],
    ['a pipeline of another major version', sliPipeline(4)],
    ['a pipeline without a numeric version', sliPipeline('3.6')],
  ])('ignores %s', (_, pipeline) => {
    expect(selectMigrationCandidate(pipeline)).toEqual({ type: 'not_applicable' });
  });
});

describe('patchSliPipeline', () => {
  it('replaces the date_index_name processor with the routing processors in place', () => {
    expect(
      patchSliPipeline('pipeline-id', sliPipeline(3.5), { version: 3.5, processorIndex: 1 })
    ).toEqual({
      id: 'pipeline-id',
      description: 'Ingest pipeline for SLO rollup data',
      processors: [ID_PROCESSOR, ...getSLIRoutingProcessors(3.5), CUSTOM_PROCESSOR],
      _meta: { description: 'Ingest pipeline for SLO rollup data', version: 3.5, managed: true },
    });
  });
});

describe('migrateSliPipelines', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let logger: MockedLogger;
  let pipelines: Record<string, IngestPipeline>;
  const { signal } = new AbortController();

  const setup = (installed: Record<string, IngestPipeline>, routingInstalled = true) => {
    pipelines = installed;
    esClient.ingest.getPipeline.mockImplementation(async (params) => {
      const id = params?.id ?? '';
      if (id === SLI_ROUTING_PIPELINE_NAME) {
        return routingInstalled ? { [id]: { processors: [] } } : {};
      }
      if (id.endsWith('*')) {
        return { ...pipelines };
      }
      return pipelines[id] ? { [id]: pipelines[id] } : {};
    });
  };

  const migrate = (state = {}, params = {}) =>
    migrateSliPipelines(state, { esClient, logger, signal, now: NOW }, params);

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
  });

  it('migrates every v3.x pipeline that still writes with its own date_index_name', async () => {
    setup({
      '.slo-observability.sli.pipeline-a-1': sliPipeline(3.6),
      '.slo-observability.sli.pipeline-b-1': sliPipeline(3.5),
      '.slo-observability.sli.pipeline-c-1': routedPipeline(3.6),
    });

    await expect(migrate()).resolves.toEqual({
      lastFullScanAt: NOW.getTime(),
      lastScanCandidates: 0,
    });

    expect(esClient.ingest.putPipeline).toHaveBeenCalledTimes(2);
    expect(esClient.ingest.putPipeline).toHaveBeenCalledWith(
      patchSliPipeline('.slo-observability.sli.pipeline-b-1', sliPipeline(3.5), {
        version: 3.5,
        processorIndex: 1,
      }),
      { signal }
    );
    expect(logger.info).toHaveBeenCalledWith(
      'Migrated 2 SLI pipelines to the shared routing pipeline'
    );
  });

  it('skips and logs a pipeline whose prefix does not match its version', async () => {
    setup({ '.slo-observability.sli.pipeline-a-1': sliPipeline(3.6, '.custom.') });

    await migrate();

    expect(esClient.ingest.putPipeline).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('does not match its version'));
  });

  it('migrates nothing while the routing pipeline is missing', async () => {
    setup({ '.slo-observability.sli.pipeline-a-1': sliPipeline(3.6) }, false);

    await expect(migrate({ cursor: 'x' })).resolves.toEqual({ cursor: 'x' });
    expect(esClient.ingest.putPipeline).not.toHaveBeenCalled();
  });

  it('resumes from the cursor on the next run once the page budget is spent', async () => {
    setup({
      '.slo-observability.sli.pipeline-a-1': sliPipeline(3.6),
      '.slo-observability.sli.pipeline-b-1': sliPipeline(3.6),
      '.slo-observability.sli.pipeline-c-1': sliPipeline(3.6),
    });

    const state = await migrate({}, { pageSize: 1, maxPages: 2 });

    expect(state).toEqual({ cursor: '.slo-observability.sli.pipeline-b-1' });
    expect(esClient.ingest.putPipeline).toHaveBeenCalledTimes(2);

    esClient.ingest.putPipeline.mockClear();
    await migrate(state, { pageSize: 1, maxPages: 2 });

    expect(esClient.ingest.putPipeline).toHaveBeenCalledTimes(1);
    expect(esClient.ingest.putPipeline).toHaveBeenCalledWith(
      expect.objectContaining({ id: '.slo-observability.sli.pipeline-c-1' }),
      { signal }
    );
  });

  it('skips the scan for a day after a full scan found nothing to migrate', async () => {
    setup({});

    const state = { lastFullScanAt: NOW.getTime() - DAY_MS + 1, lastScanCandidates: 0 };
    await expect(migrate(state)).resolves.toBe(state);
    expect(esClient.ingest.getPipeline).not.toHaveBeenCalled();
  });

  it('counts a pipeline that failed to migrate as left for the next scan', async () => {
    setup({ '.slo-observability.sli.pipeline-a-1': sliPipeline(3.6) });
    esClient.ingest.putPipeline.mockRejectedValue(new Error('boom'));

    await expect(migrate()).resolves.toEqual({
      lastFullScanAt: NOW.getTime(),
      lastScanCandidates: 1,
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to migrate SLI pipeline [.slo-observability.sli.pipeline-a-1]: boom'
    );
  });

  it('keeps the cursor when aborted', async () => {
    const controller = new AbortController();
    setup({ '.slo-observability.sli.pipeline-a-1': sliPipeline(3.6) });
    esClient.ingest.putPipeline.mockImplementation(async () => {
      controller.abort();
      throw new EsErrors.RequestAbortedError('aborted');
    });

    await expect(
      migrateSliPipelines(
        { cursor: '.slo-observability.sli.pipeline-0' },
        { esClient, logger, signal: controller.signal, now: NOW }
      )
    ).resolves.toEqual({ cursor: '.slo-observability.sli.pipeline-0' });
  });
});
