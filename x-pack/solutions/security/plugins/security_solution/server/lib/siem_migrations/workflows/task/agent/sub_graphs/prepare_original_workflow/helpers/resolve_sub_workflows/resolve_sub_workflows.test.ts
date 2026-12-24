/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatSubWorkflows, getResolveSubWorkflows } from './resolve_sub_workflows';

const migrationWith = (titles: string[]) =>
  getResolveSubWorkflows({
    dataClient: {
      items: {
        getByQuery: async () => ({
          total: titles.length,
          data: titles.map((title) => ({ original_workflow: { title } })),
        }),
      },
    } as never,
    migrationId: 'migration-1',
    spaceId: 'default',
  });
const stored = (story: { name: string }) => ({
  id: 'ingest-id',
  vendor: 'tines' as const,
  title: story.name,
  format: 'json' as const,
  data: JSON.stringify(story),
});
const webhook = { type: 'Agents::WebhookAgent', name: 'Receive alert', guid: 'a1', options: {} };
const callStory = (reference: string, extra: object = {}) => ({
  type: 'Agents::SendToStoryAgent',
  name: 'Query MISP',
  guid: 'a2',
  options: { story: reference },
  ...extra,
});
const storyCalling = (...calls: object[]) => ({
  name: 'Alert testing',
  agents: [webhook, ...calls],
  links: [],
});

describe('resolveSubWorkflows', () => {
  it.each([
    ['a STORY path with a team', '{{ .STORY.elastic_test.misp_query }}'],
    ['a STORY path without a team', '<<STORY.misp_query>>'],
    ['a Liquid story tag', '{% story MISP query %}'],
  ])(
    'should give a sub-story called through %s the workflow id of the stored original workflow',
    async (_form, reference) => {
      const { sub_workflows: subWorkflows } = await migrationWith(['MISP query'])({
        original_workflow: stored(storyCalling(callStory(reference))),
      });
      expect(subWorkflows).toEqual([
        { action: 'Query MISP', name: 'MISP query', workflow_id: 'tines-default-misp-query' },
      ]);
    }
  );

  it('should resolve an original workflow that calls itself to its own workflow id', async () => {
    // Real exports call themselves with send_to_stories: [] (e.g. luduslibrum analyze-urls-in-urlscan.json)
    const self = {
      name: 'Analyze URLs',
      agents: [webhook, callStory('<<STORY.analyze_urls>>')],
      links: [],
    };
    const { sub_workflows: subWorkflows } = await migrationWith([])({
      original_workflow: stored(self),
    });
    expect(subWorkflows.map(({ workflow_id: workflowId }) => workflowId)).toEqual([
      'tines-default-analyze-urls',
    ]);
  });

  it('should mark the original workflow untranslatable when a called story is in neither the export nor the migration', async () => {
    const output = await migrationWith([])({
      original_workflow: stored(storyCalling(callStory('<<STORY.misp_query>>'))),
    });
    expect(output.unsupported_reasons).toEqual([
      'Sub-story "misp_query" is called by "Query MISP" but is neither in the export nor in this migration. Upload it with the parent story.',
    ]);
  });

  it('should ignore a disabled Send to Story action', async () => {
    const output = await migrationWith([])({
      original_workflow: stored(
        storyCalling(callStory('<<STORY.misp_query>>', { disabled: true }))
      ),
    });
    expect([output.sub_workflows, output.unsupported_reasons]).toEqual([[], []]);
  });

  it.each([
    ['embedded in the export', [{ name: 'MISP query', agents: [webhook], links: [] }]],
    [
      'nested inside an embedded sub-story',
      [
        {
          name: 'Enrich',
          agents: [webhook],
          links: [],
          send_to_stories: [{ name: 'MISP query', agents: [webhook], links: [] }],
        },
      ],
    ],
  ])('should resolve a sub-story %s without the migration', async (_case, sendToStories) => {
    // Real exports: alert-testing.json, spam-analysis.json
    const story = {
      ...storyCalling(callStory('<<STORY.misp_query>>')),
      send_to_stories: sendToStories,
    };
    const { sub_workflows: subWorkflows } = await migrationWith([])({
      original_workflow: stored(story),
    });
    expect(subWorkflows.map(({ workflow_id: workflowId }) => workflowId)).toEqual([
      'tines-default-misp-query',
    ]);
  });
});

describe('formatSubWorkflows', () => {
  it('should list each called story once with its workflow id', () => {
    const misp = {
      action: 'Query MISP',
      name: 'MISP query',
      workflow_id: 'tines-default-misp-query',
    };
    expect(formatSubWorkflows([misp, { ...misp, action: 'Query MISP again' }])).toBe(
      '## Sub-stories\n- "MISP query" → workflow.execute with workflow-id: tines-default-misp-query'
    );
  });
});
