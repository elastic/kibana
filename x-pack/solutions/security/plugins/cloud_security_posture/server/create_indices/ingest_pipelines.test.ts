/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IngestProcessorContainer } from '@elastic/elasticsearch/lib/api/types';
import { latestFindingsPipelineIngestConfig, scorePipelineIngestConfig } from './ingest_pipelines';

const setProcessorsFor = (processors: IngestProcessorContainer[] | undefined) =>
  (processors ?? []).flatMap((processor) => (processor?.set ? [processor.set] : []));

describe('CSP ingest pipelines', () => {
  it('score pipeline stamps both @timestamp and event.ingested at ingest time', () => {
    expect(setProcessorsFor(scorePipelineIngestConfig.processors)).toEqual(
      expect.arrayContaining([
        { field: '@timestamp', value: '{{_ingest.timestamp}}' },
        { field: 'event.ingested', value: '{{_ingest.timestamp}}' },
      ])
    );
  });

  it('latest findings pipeline stamps event.ingested at ingest time', () => {
    expect(setProcessorsFor(latestFindingsPipelineIngestConfig.processors)).toEqual(
      expect.arrayContaining([{ field: 'event.ingested', value: '{{_ingest.timestamp}}' }])
    );
  });
});
