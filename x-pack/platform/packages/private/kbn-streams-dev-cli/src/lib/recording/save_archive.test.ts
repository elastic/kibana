/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { parseArchiveDocuments } from '@kbn/streams-plugin/test/fixtures_support/metrics/read_archive';
import { saveArchive } from './save_archive';

const hit = (id: string, name: string) => ({
  _index: '.ds-metrics-streams.otel-default-000001',
  _id: id,
  _source: { name },
});

const clientWith = (hits: object[], total: number) => ({
  search: jest.fn().mockResolvedValue({ hits: { total: { value: total }, hits } }),
  indices: { getMapping: jest.fn().mockResolvedValue({ index: { mappings: { properties: {} } } }) },
});

describe('saveArchive', () => {
  it('writes a data file that the reader returns document for document', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'streams-archive-'));

    const { count } = await saveArchive({
      esClient: clientWith([hit('1', 'first'), hit('2', 'second')], 2),
      index: 'metrics-streams.otel-default',
      query: { match_all: {} },
      directory,
    });

    expect(count).toBe(2);
    expect(parseArchiveDocuments(readFileSync(join(directory, 'data.json.gz')))).toEqual([
      { name: 'first' },
      { name: 'second' },
    ]);
  });

  it('writes the mappings next to the data', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'streams-archive-'));

    await saveArchive({
      esClient: clientWith([hit('1', 'first')], 1),
      index: 'metrics-streams.otel-default',
      query: { match_all: {} },
      directory,
    });

    expect(JSON.parse(readFileSync(join(directory, 'mappings.json'), 'utf8'))).toEqual({
      index: { mappings: { properties: {} } },
    });
  });

  it('refuses a capture that does not fit in one page', async () => {
    await expect(
      saveArchive({
        esClient: clientWith([hit('1', 'first')], 10001),
        index: 'metrics-streams.otel-default',
        query: { match_all: {} },
        directory: mkdtempSync(join(tmpdir(), 'streams-archive-')),
      })
    ).rejects.toThrow('The query matches 10001 documents');
  });
});
