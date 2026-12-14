/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MigrationTranslationResult } from '../../../../../../common/siem_migrations/constants';
import { getWorkflowMigrationAgent } from './graph';

const mockGeneratorInvoke = jest.fn();
jest.mock('@kbn/agent-builder-workflow-gen', () => ({
  DEFAULT_MAX_RETRIES: 3,
  DEFAULT_RECURSION_LIMIT: 40,
  createGenerateWorkflowGraph: () => ({ invoke: mockGeneratorInvoke }),
}));

const webhook = { type: 'Agents::WebhookAgent', name: 'Receive alert', guid: 'a1', options: {} };
const callStory = (reference: string) => ({
  type: 'Agents::SendToStoryAgent',
  name: 'Call',
  guid: 'a2',
  options: { story: reference },
});
const fidelityReport = {
  constructs: [
    {
      action_guid: 'a1',
      action_name: 'Receive alert',
      action_slug: 'receive_alert',
      construct: 'Agents::WebhookAgent',
      verdict: 'translated',
      target: 'manual trigger',
      intent: 'Receives alerts',
      reason: 'manual trigger with alert input',
      remediation: null,
    },
  ],
  further_actions: [],
};
const migrationTitles = ['Receive alert', 'MISP query'];
const agent = getWorkflowMigrationAgent({
  model: { chatModel: { withStructuredOutput: () => async () => fidelityReport } } as never,
  workflowsApi: {} as never,
  dataClient: {
    items: {
      getByQuery: async () => ({
        total: migrationTitles.length,
        data: migrationTitles.map((title) => ({ original_workflow: { title } })),
      }),
    },
  } as never,
  migrationId: 'migration-1',
  request: {} as never,
  spaceId: 'default',
  logger: { debug: jest.fn() } as never,
});
const run = (story: object) =>
  agent.invoke({
    id: 'item-1',
    original_workflow: {
      id: 'ingest-id',
      vendor: 'tines',
      title: 'Receive alert',
      format: 'json',
      data: JSON.stringify(story),
    },
  });
const story = (...agents: object[]) => ({
  name: 'Receive alert',
  agents: [webhook, ...agents],
  links: [],
});

describe('Workflow Migration Graph', () => {
  beforeEach(() => mockGeneratorInvoke.mockReset());

  it('should store the generated YAML with a full result and leave the workflow uninstalled', async () => {
    mockGeneratorInvoke.mockResolvedValue({
      yaml: 'version: "1"\nsteps: []',
      validation: { valid: true, errors: [] },
    });
    const result = await run(story());
    expect([result.translation_result, result.elastic_workflow]).toEqual([
      MigrationTranslationResult.FULL,
      { title: 'Receive alert', yaml: 'version: "1"\nsteps: []' },
    ]);
  });

  it('should return a partial result with the invalid YAML when validation never passes', async () => {
    mockGeneratorInvoke.mockResolvedValue({
      yaml: 'steps: oops',
      validation: { valid: false, errors: ['steps: Expected array'] },
    });
    const result = await run(story());
    expect([result.translation_result, result.elastic_workflow?.yaml]).toEqual([
      MigrationTranslationResult.PARTIAL,
      'steps: oops',
    ]);
  });

  it('should fail the item when the generator produces no YAML', async () => {
    mockGeneratorInvoke.mockResolvedValue({ yaml: '' });
    await expect(run(story())).rejects.toThrow('The generator did not produce a workflow');
  });

  it('should tell the generator the workflow id of each called sub-story', async () => {
    mockGeneratorInvoke.mockResolvedValue({
      yaml: 'steps: []',
      validation: { valid: true, errors: [] },
    });
    await run(story(callStory('<<STORY.misp_query>>')));
    expect(mockGeneratorInvoke.mock.calls[0][0].additionalContext).toContain(
      '- "MISP query" → workflow.execute with workflow-id: tines-default-misp-query'
    );
  });

  it('should not call the generator when a called story is in neither the export nor the migration', async () => {
    const result = await run(story(callStory('{{ .STORY.team.missing }}')));
    expect([
      result.translation_result,
      result.unsupported_reasons,
      mockGeneratorInvoke.mock.calls.length,
    ]).toEqual([
      MigrationTranslationResult.UNTRANSLATABLE,
      [
        'Sub-story "missing" is called by "Call" but is neither in the export nor in this migration. Upload it with the parent story.',
      ],
      0,
    ]);
  });

  it('should not call the generator when the original workflow has an unsupported action', async () => {
    const result = await run(story({ type: 'Agents::RunScriptAgent', name: 'Script', guid: 'x' }));
    expect([result.translation_result, mockGeneratorInvoke.mock.calls.length]).toEqual([
      MigrationTranslationResult.UNTRANSLATABLE,
      0,
    ]);
  });
});
