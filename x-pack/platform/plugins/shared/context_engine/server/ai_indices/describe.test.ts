/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import { describeAiIndex } from './describe';
import { describeAiIndexAggregations } from './describe_aggregations';
import { describeAiIndexFields } from './describe_fields';
import { buildExampleQueries } from './example_queries';

jest.mock('./describe_fields');
jest.mock('./describe_aggregations');

const describeAiIndexFieldsMock = jest.mocked(describeAiIndexFields);
const describeAiIndexAggregationsMock = jest.mocked(describeAiIndexAggregations);

const aiIndex: AiIndexItem = {
  id: 'support',
  description: 'Support KIs',
  dest: { type: 'index', value: 'ai-index-idx-support*' },
  managed: true,
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-01-01T00:00:00.000Z',
  date_modified: '2026-01-01T00:00:00.000Z',
};

const fields = [
  { path: 'content.semantic', type: 'semantic_text', searchable: true, aggregatable: false },
  { path: 'title', type: 'text', searchable: true, aggregatable: false },
  { path: 'type', type: 'keyword', searchable: true, aggregatable: true },
  { path: 'weight', type: 'binary', searchable: false, aggregatable: false },
];

const exampleQueriesBlock = [
  'Example queries (adapt field names for non-canonical indices)',
  ...buildExampleQueries(aiIndex.dest).flatMap(({ title, esql }) => ['', title, esql]),
].join('\n');

const memoryAwareExampleQueriesBlock = [
  'Example queries (adapt field names for non-canonical indices)',
  ...buildExampleQueries(aiIndex.dest, { excludeMemory: true }).flatMap(({ title, esql }) => [
    '',
    title,
    esql,
  ]),
].join('\n');

describe('describeAiIndex', () => {
  const esClient = {} as ElasticsearchClient;
  const params = { esClient, aiIndex, spaceId: 'marketing', includeMemory: false };

  beforeEach(() => {
    describeAiIndexFieldsMock.mockReset();
    describeAiIndexFieldsMock.mockResolvedValue({
      fields,
      allFields: fields,
      semanticFields: ['content.semantic'],
      omittedFieldCount: 0,
    });
    describeAiIndexAggregationsMock.mockReset();
    describeAiIndexAggregationsMock.mockResolvedValue({
      kiTypeCounts: [
        { type: 'document', count: 7 },
        { type: 'detection rule', count: 2 },
      ],
      tagCounts: [{ tag: 'billing, invoices', count: 3 }],
    });
  });

  it('renders every section one item per line, keys quoted', async () => {
    const response = await describeAiIndex(params);

    expect(describeAiIndexFieldsMock).toHaveBeenCalledWith({
      esClient,
      target: 'ai-index-idx-support*',
    });
    expect(describeAiIndexAggregationsMock).toHaveBeenCalledWith({
      esClient,
      dest: aiIndex.dest,
      spaceId: 'marketing',
      fields,
    });
    expect(response).toBe(
      [
        'AI-index registry ID: support',
        'Support KIs',
        'Backing Elasticsearch target (use only in ES|QL queries): ai-index-idx-support*',
        '',
        'Fields',
        'content.semantic: semantic_text, searchable',
        'title: text, searchable',
        'type: keyword, searchable, aggregatable',
        'weight: binary',
        '',
        'Semantic fields',
        'content.semantic',
        '',
        'Knowledge item types',
        '"document": 7',
        '"detection rule": 2',
        '',
        'Tags',
        '"billing, invoices": 3',
        '',
        exampleQueriesBlock,
      ].join('\n')
    );
  });

  it('omits the description line when the AI index has none', async () => {
    const { description, ...withoutDescription } = aiIndex;

    const response = await describeAiIndex({ ...params, aiIndex: withoutDescription });

    expect(response.split('\n').slice(0, 2)).toEqual([
      'AI-index registry ID: support',
      'Backing Elasticsearch target (use only in ES|QL queries): ai-index-idx-support*',
    ]);
  });

  it('reports omitted fields in the heading', async () => {
    describeAiIndexFieldsMock.mockResolvedValue({
      fields: [fields[1]],
      allFields: fields,
      semanticFields: [],
      omittedFieldCount: 3,
    });

    const response = await describeAiIndex(params);

    expect(response).toContain('\nFields (showing 1 of 4)\n');
    expect(response).not.toContain('Semantic fields');
  });

  it('gates counts on the uncapped field list, so type/tags beyond the display cap still count', async () => {
    const [content, title, type] = fields;
    describeAiIndexFieldsMock.mockResolvedValue({
      fields: [content, title],
      allFields: [content, title, type],
      semanticFields: [],
      omittedFieldCount: 1,
    });

    const response = await describeAiIndex(params);

    expect(describeAiIndexAggregationsMock).toHaveBeenCalledWith(
      expect.objectContaining({ fields: [content, title, type] })
    );
    expect(response).not.toContain('\ntype: keyword');
    expect(response).toContain('\nKnowledge item types\n"document": 7\n');
  });

  it('drops empty sections but always renders the example queries', async () => {
    describeAiIndexFieldsMock.mockResolvedValue({
      fields: [],
      allFields: [],
      semanticFields: [],
      omittedFieldCount: 0,
    });
    describeAiIndexAggregationsMock.mockResolvedValue({ kiTypeCounts: [], tagCounts: [] });

    const response = await describeAiIndex(params);

    expect(response).toContain('\n\nFields\n(none)\n\n');
    expect(response).not.toContain('Knowledge item types');
    expect(response).not.toContain('\nTags\n');
    expect(response.endsWith(exampleQueriesBlock)).toBe(true);
  });

  it('renders memory capability and counts dreamed KIs but not legacy memory KIs', async () => {
    describeAiIndexAggregationsMock.mockResolvedValue({
      kiTypeCounts: [
        { type: 'memory.session', count: 2 },
        { type: 'memory.session_fact', count: 7 },
        { type: 'document', count: 3 },
        { type: 'memory.relationship', count: 4 },
      ],
      tagCounts: [],
    });

    const response = await describeAiIndex({
      ...params,
      aiIndex: {
        ...aiIndex,
        managed: false,
        dreaming: { enabled: true, facts: [{ type: 'preference' }] },
      },
      includeMemory: true,
    });

    expect(response).toContain('\nMemory\nThis AI index takes memories.');
    expect(response).toContain(`with \`${aiIndex.id}\` in aiIndexIds`);
    expect(response).toContain('\nKnowledge item types\n"document": 3\n"memory.relationship": 4\n');
    expect(response).not.toContain('"memory.session": 2');
    expect(response).not.toContain('"memory.session_fact": 7');
    expect(response).toContain(
      '| WHERE type IS NULL OR (type != "memory.session" AND type != "memory.session_fact")'
    );
    expect(response).toContain(
      '\nDreaming stores what it learns as fact.<type> and entity.<type> KIs, linked by memory.relationship KIs.'
    );
    expect(response).toContain(
      '\nThe attributes of a memory.relationship KI hold the ids of the KIs it links, "relationship.from" and "relationship.to", and its type, "relationship.relation". Read them with FIELD_EXTRACT. For example, this keeps only the relationships that go from a KI (?id); use "relationship.to" for the ones that go to it:\n| WHERE type == "memory.relationship" AND FIELD_EXTRACT(attributes, "relationship.from") == ?id\n'
    );
    expect(response).toContain(
      '\nOlder memory.session and memory.session_fact KIs may remain. Unless the task specifically calls for them, exclude them from ordinary KI retrieval:\n'
    );
    expect(response).not.toContain('type == "memory.session_fact"');
    expect(response).not.toContain('source conversations');
    expect(response.endsWith(memoryAwareExampleQueriesBlock)).toBe(true);
  });

  it('shows memory capability for a managed AI index with dreaming turned on', async () => {
    const response = await describeAiIndex({
      ...params,
      aiIndex: { ...aiIndex, dreaming: { enabled: true, facts: [{ type: 'preference' }] } },
      includeMemory: true,
    });

    expect(response).toContain('\nMemory\nThis AI index takes memories.');
  });

  it('omits memory capability when memory writes are disabled', async () => {
    const response = await describeAiIndex(params);

    expect(response).not.toContain('\nMemory\n');
    expect(response).not.toContain('platform.context_engine.remember');
  });

  it('passes the user scope to the counts', async () => {
    await describeAiIndex({ ...params, userId: 'alice' });

    expect(describeAiIndexAggregationsMock).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: 'marketing', userId: 'alice' })
    );
  });

  it('omits memory capability when the memory feature flag is disabled', async () => {
    const response = await describeAiIndex({
      ...params,
      aiIndex: {
        ...aiIndex,
        managed: false,
        dreaming: { enabled: true, facts: [{ type: 'preference' }] },
      },
    });

    expect(response).not.toContain('\nMemory\n');
    expect(response).not.toContain('platform.context_engine.remember');
    expect(response).not.toContain('memory.session');
    expect(response.endsWith(exampleQueriesBlock)).toBe(true);
  });
});
