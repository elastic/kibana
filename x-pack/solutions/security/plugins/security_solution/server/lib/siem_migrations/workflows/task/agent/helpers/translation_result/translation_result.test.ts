/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MigrationTranslationResult } from '../../../../../../../../common/siem_migrations/constants';
import { getTranslationResult, type TranslationResultInput } from './translation_result';

const translate = getTranslationResult({});
const translated = {
  action_guid: 'a2',
  action_name: 'Prepare message',
  action_slug: 'prepare_message',
  construct: 'Agents::EventTransformationAgent',
  verdict: 'translated' as const,
  target: 'data.set',
  intent: 'Prepares a custom message',
  reason: 'message_only transform',
  remediation: null,
};
const full = (): TranslationResultInput => ({
  originalWorkflow: { id: 'ingest-id', vendor: 'tines', title: 'Alert testing', format: 'json', data: '{}' },
  unsupportedReasons: [],
  generatedWorkflow: { yaml: 'steps: []', valid: true, errors: [] },
  fidelityReport: { constructs: [translated], further_actions: [] },
});

describe('translationResult', () => {
  it('should be full when the YAML is valid and every construct is translated', async () => {
    expect((await translate(full())).translation_result).toBe(MigrationTranslationResult.FULL);
  });

  it('should not mark the workflow as installed, since the stable id is only persisted at install', async () => {
    expect((await translate(full())).elastic_workflow).not.toHaveProperty('id');
  });

  it.each([
    ['the YAML is invalid', { generatedWorkflow: { yaml: 'steps: []', valid: false, errors: ['bad'] } }],
    ['a placeholder value remains', { generatedWorkflow: { yaml: 'connector-id: REPLACE_ME_slack_connector', valid: true, errors: [] } }],
    ['a construct is partially translated', { fidelityReport: { constructs: [{ ...translated, verdict: 'partial' as const }], further_actions: [] } }],
    ['the YAML has a partial marker the judge missed', { generatedWorkflow: { yaml: 'steps: [] # TINES-PARTIAL: polling loop', valid: true, errors: [] } }],
    ['the judge reports untranslatable but the YAML has no marker', { fidelityReport: { constructs: [{ ...translated, verdict: 'untranslatable' as const }], further_actions: [] } }],
  ])('should be partial when %s', async (_case, overrides) => {
    expect((await translate({ ...full(), ...overrides })).translation_result).toBe(
      MigrationTranslationResult.PARTIAL
    );
  });

  it('should be untranslatable but keep the YAML for review when the YAML has an untranslatable marker', async () => {
    const generatedWorkflow = {
      yaml: 'steps: [] # TINES-UNTRANSLATABLE: TINES_ENCRYPT, output used by send',
      valid: true,
      errors: [],
    };
    const output = await translate({ ...full(), generatedWorkflow });
    expect([output.translation_result, Boolean(output.elastic_workflow.yaml)]).toEqual([
      MigrationTranslationResult.UNTRANSLATABLE,
      true,
    ]);
  });

  it('should be untranslatable with the reasons in the summary when the original workflow is unsupported', async () => {
    const output = await translate({
      ...full(),
      unsupportedReasons: ['Sub-story "x" is missing'],
      generatedWorkflow: undefined,
      fidelityReport: undefined,
    });
    expect([
      output.translation_result,
      output.comments[0].message.includes('Sub-story "x" is missing'),
    ]).toEqual([MigrationTranslationResult.UNTRANSLATABLE, true]);
  });

  it('should show each Tines action with its workflow step, intent and fidelity in the summary', async () => {
    expect((await translate(full())).comments[0].message).toContain(
      '| Prepare message | data.set | Prepares a custom message | Translated. message_only transform |'
    );
  });

  it('should render the action table without blank lines between rows', async () => {
    const output = await translate({
      ...full(),
      fidelityReport: {
        constructs: [translated, { ...translated, action_guid: 'a3', action_name: 'Notify Slack' }],
        further_actions: [],
      },
    });
    expect(output.comments[0].message).toContain(
      [
        '| Tines Action | Workflow Step | Intent | Fidelity |',
        '| --- | --- | --- | --- |',
        '| Prepare message | data.set | Prepares a custom message | Translated. message_only transform |',
        '| Notify Slack | data.set | Prepares a custom message | Translated. message_only transform |',
      ].join('\n')
    );
  });

  it('should keep the summary table intact when a name contains a pipe', async () => {
    const piped = { ...translated, action_name: 'Lookup | enrich' };
    expect(
      (await translate({ ...full(), fidelityReport: { constructs: [piped], further_actions: [] } }))
        .comments[0].message
    ).toContain('| Lookup \\| enrich |');
  });

  it('should count constructs in code, one per row', async () => {
    const output = await translate({
      ...full(),
      fidelityReport: {
        constructs: [translated, { ...translated, verdict: 'partial' as const }],
        further_actions: [],
      },
    });
    expect(output.comments[0].message).toContain(
      'Translated: 1 · Partially translated: 1 · Not translated: 0'
    );
  });
});
