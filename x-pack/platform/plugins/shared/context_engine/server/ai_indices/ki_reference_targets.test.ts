/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { buildAiIndexSpaceFilter } from '../../common/space_filter';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import { findReferenceTargets } from './ki_reference_targets';

const INDEX_DEST: AiIndexDest = { type: 'index', value: 'ai-index-idx-sample' };
const DATA_STREAM_DEST: AiIndexDest = { type: 'data_stream', value: 'ai-index-ds-sample' };

describe('findReferenceTargets', () => {
  const search = jest.fn();
  const esClient = { search } as unknown as ElasticsearchClient;

  beforeEach(() => {
    search.mockReset();
  });

  it('does not search when no reference points at a KI', async () => {
    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [
        { uri: 'session-memory://m-1', relation: 'derived_from', description: 'A note' },
        { uri: 'session://c-1/t-1', relation: 'derived_from' },
        null,
      ],
    });

    expect(targets).toEqual({});
    expect(search).not.toHaveBeenCalled();
  });

  it('resolves KIs of an index without collapsing, including ones without an id field', async () => {
    search.mockResolvedValue({
      hits: {
        hits: [
          { _id: 'legacy-1', _index: 'ai-index-idx-sample', _source: { title: 'Legacy one' } },
          { _id: 'legacy-2', _index: 'ai-index-idx-sample', _source: { title: 'Legacy two' } },
          {
            _id: 'es-id',
            _index: 'ai-index-idx-sample',
            _source: {
              id: 'fact-1',
              title: 'A fact',
              governance: { lifecycle: { status: 'deleted' } },
            },
          },
        ],
      },
    });

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'space-a',
      references: [
        { uri: 'ki://legacy-1', relation: 'relates_to' },
        { uri: 'ki://legacy-2', relation: 'relates_to' },
        { uri: 'ki://fact-1', relation: 'supersedes' },
        { uri: 'ki://fact-1', relation: 'derived_from' },
      ],
    });

    const [request] = search.mock.calls[0];
    expect(request.collapse).toBeUndefined();
    expect(request.query.bool.filter).toContainEqual(buildAiIndexSpaceFilter('space-a'));
    expect(request.query.bool.filter[0].bool.should[0]).toEqual({
      terms: { id: ['legacy-1', 'legacy-2', 'fact-1'] },
    });
    expect(targets).toEqual({
      'ki://legacy-1': { index: 'ai-index-idx-sample', title: 'Legacy one' },
      'ki://legacy-2': { index: 'ai-index-idx-sample', title: 'Legacy two' },
      'ki://fact-1': { index: 'ai-index-idx-sample', title: 'A fact', status: 'deleted' },
    });
  });

  it('collapses data stream revisions by id and picks the current one of each', async () => {
    search.mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'collapsed-a',
            _index: '.ds-ai-index-ds-sample-000002',
            inner_hits: {
              revisions: {
                hits: {
                  hits: [
                    {
                      _id: 'rev-a',
                      _index: '.ds-ai-index-ds-sample-000002',
                      sort: [200],
                      _source: { id: 'entity-a', title: 'Old name' },
                    },
                    {
                      _id: 'rev-z',
                      _index: '.ds-ai-index-ds-sample-000002',
                      sort: [200],
                      _source: { id: 'entity-a', title: 'New name' },
                    },
                    {
                      _id: 'rev-m',
                      _index: '.ds-ai-index-ds-sample-000001',
                      sort: [100],
                      _source: { id: 'entity-a', title: 'Oldest name' },
                    },
                  ],
                },
              },
            },
          },
          {
            _id: 'collapsed-b',
            _index: '.ds-ai-index-ds-sample-000001',
            inner_hits: {
              revisions: {
                hits: {
                  hits: [
                    {
                      _id: 'rev-b',
                      _index: '.ds-ai-index-ds-sample-000001',
                      sort: [50],
                      _source: { id: 'entity-b', title: 'Entity B' },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    });

    const targets = await findReferenceTargets(esClient, {
      dest: DATA_STREAM_DEST,
      spaceId: 'default',
      references: [
        { uri: 'ki://entity-a', relation: 'relates_to' },
        { uri: 'ki://entity-b', relation: 'relates_to' },
      ],
    });

    const [request] = search.mock.calls[0];
    expect(request.collapse).toEqual(
      expect.objectContaining({
        field: 'id',
        inner_hits: expect.objectContaining({ name: 'revisions', size: 10 }),
      })
    );
    expect(request.query).toEqual({
      bool: {
        filter: [{ terms: { id: ['entity-a', 'entity-b'] } }, buildAiIndexSpaceFilter('default')],
      },
    });
    expect(targets).toEqual({
      'ki://entity-a': { index: '.ds-ai-index-ds-sample-000002', title: 'New name' },
      'ki://entity-b': { index: '.ds-ai-index-ds-sample-000001', title: 'Entity B' },
    });
  });

  it('leaves out targets the search does not return', async () => {
    search.mockResolvedValue({ hits: { hits: [] } });

    const targets = await findReferenceTargets(esClient, {
      dest: INDEX_DEST,
      spaceId: 'default',
      references: [{ uri: 'ki://hidden-in-space', relation: 'relates_to' }],
    });

    expect(targets).toEqual({});
  });
});
