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
  originalWorkflow: {
    id: 'ingest-id',
    vendor: 'tines',
    title: 'Alert testing',
    format: 'json',
    data: '{}',
  },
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
    [
      'the YAML is invalid',
      { generatedWorkflow: { yaml: 'steps: []', valid: false, errors: ['bad'] } },
    ],
    [
      'a placeholder value remains',
      {
        generatedWorkflow: {
          yaml: 'connector-id: REPLACE_ME_slack_connector',
          valid: true,
          errors: [],
        },
      },
    ],
    [
      'a construct is partially translated',
      {
        fidelityReport: {
          constructs: [{ ...translated, verdict: 'partial' as const }],
          further_actions: [],
        },
      },
    ],
    [
      'the YAML has a partial marker the judge missed',
      { generatedWorkflow: { yaml: 'steps: [] # Partial: polling loop', valid: true, errors: [] } },
    ],
    [
      'the judge reports untranslatable but the YAML has no marker',
      {
        fidelityReport: {
          constructs: [{ ...translated, verdict: 'untranslatable' as const }],
          further_actions: [],
        },
      },
    ],
  ])('should be partial when %s', async (_case, overrides) => {
    expect((await translate({ ...full(), ...overrides })).translation_result).toBe(
      MigrationTranslationResult.PARTIAL
    );
  });

  it('should be untranslatable but keep the YAML for review when the YAML has an untranslatable marker', async () => {
    const generatedWorkflow = {
      yaml: 'steps: [] # Untranslatable: TINES_ENCRYPT, output used by send',
      valid: true,
      errors: [],
    };
    const output = await translate({ ...full(), generatedWorkflow });
    expect([output.translation_result, output.elastic_workflow.yaml]).toEqual([
      MigrationTranslationResult.UNTRANSLATABLE,
      generatedWorkflow.yaml,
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
      '| Prepare message | data.set | Prepares a custom message | 🟢 Full |'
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
        '| Tines Action | Workflow step | Intent | Status |',
        '| --- | --- | --- | --- |',
        '| Prepare message | data.set | Prepares a custom message | 🟢 Full |',
        '| Notify Slack | data.set | Prepares a custom message | 🟢 Full |',
      ].join('\n')
    );
  });

  it.each([
    ['a pipe', 'Lookup | enrich', String.raw`Lookup \| enrich`],
    ['a backslash', String.raw`Lookup\enrich`, String.raw`Lookup\\enrich`],
    ['a backslash before a pipe', String.raw`Lookup\|enrich`, String.raw`Lookup\\\|enrich`],
    ['a line break', 'Lookup\n  enrich', 'Lookup enrich'],
  ])('should keep an action name containing %s in one table cell', async (_, name, expected) => {
    const output = await translate({
      ...full(),
      fidelityReport: { constructs: [{ ...translated, action_name: name }], further_actions: [] },
    });
    expect(output.comments[0].message).toContain(`| ${expected} | data.set |`);
  });

  it.each([
    ['# Partial: polling loop', 'Partial'],
    ['connector-id: REPLACE_ME_http_connector', 'Partial'],
    ['# Untranslatable: unsupported function', 'Untranslatable'],
  ])('should flag %s at workflow level when no construct reports it', async (yaml, heading) => {
    const output = await translate({
      ...full(),
      generatedWorkflow: { yaml, valid: true, errors: [] },
    });
    const report = output.comments[0].message;
    expect(report).toContain('Constructs — Full: 1 · Partial: 0 · Untranslatable: 0');
    expect(report).toContain(`## Translation gaps\n\n### ${heading}\n\n#### Workflow\n\nReview`);
  });

  it('should omit empty report sections for a fully translated workflow', async () => {
    const report = (await translate(full())).comments[0].message;
    expect(report.match(/^## .+$/gm)).toEqual([
      '## Translation summary',
      '## Action-to-step mapping',
    ]);
  });

  it('should restart Action numbering per status and group related findings before next steps', async () => {
    const request = {
      ...translated,
      action_guid: 'a1',
      action_name: 'Get Okta Logs',
      target: '`get_logs` (`http`)',
      intent: 'Fetch logs',
      verdict: 'partial' as const,
      reason: '**Connector required**\n\nThe request needs a connector.',
      remediation: 'Set `connector-id`.',
    };
    const result = await translate({
      ...full(),
      generatedWorkflow: { yaml: 'steps: invalid', valid: false, errors: ['Expected an array'] },
      fidelityReport: {
        constructs: [
          translated,
          request,
          {
            ...request,
            construct: 'resource',
            intent: '`RESOURCE.tenant` → `consts.tenant`',
            reason: '**Tenant missing**\n\nThe tenant is a placeholder.',
            remediation: 'Set `consts.tenant`.',
          },
          {
            ...request,
            construct: 'formula',
            verdict: 'untranslatable',
            reason: '**Compression unavailable**\n\n`ZIP()` has no equivalent.',
            remediation: 'Compress externally.',
          },
          { ...request, action_guid: 'a3', target: '`get_next_logs` (`http`)' },
        ],
        further_actions: ['Set the tenant.', 'Configure both requests.', 'Set the tenant.'],
      },
    });
    const report = result.comments[0].message;
    expect(report.match(/^#{2,4} .+$/gm)).toEqual([
      '## Translation summary',
      '## Translation gaps',
      '### Untranslatable',
      '#### 1. Get Okta Logs — `get_logs` (`http`)',
      '### Failed',
      '#### Workflow validation',
      '### Partial',
      '#### 1. Get Okta Logs — `get_logs` (`http`)',
      '#### 2. Get Okta Logs — `get_next_logs` (`http`)',
      '## Resources',
      '## Next steps',
      '## Action-to-step mapping',
    ]);
    expect(report).toContain('Constructs — Full: 1 · Partial: 3 · Untranslatable: 1');
    expect(report).toContain('#### Workflow validation\n\n- Expected an array');
    expect(report).toContain(
      '**Resolution:** Set `connector-id`.\n\n**Tenant missing**\n\nThe tenant is a placeholder.\n\n**Resolution:** Set `consts.tenant`.'
    );
    expect(report).toContain(
      '## Resources\n\n- `RESOURCE.tenant` → `consts.tenant`\n\n## Next steps\n\n1. Set the tenant.\n2. Configure both requests.\n\n## Action-to-step mapping'
    );
    expect(report.match(/^\| Get Okta Logs .+$/gm)).toEqual([
      '| Get Okta Logs | `get_logs` (`http`) | Fetch logs | 🔴 Untranslatable |',
      '| Get Okta Logs | `get_next_logs` (`http`) | Fetch logs | 🟡 Partial |',
    ]);
  });

  it('should keep distinct steps with their findings and separate workflow-level gaps', async () => {
    const gap = { ...translated, verdict: 'partial' as const };
    const cycle = { ...gap, action_guid: null, target: null };
    const output = await translate({
      ...full(),
      fidelityReport: {
        constructs: [
          { ...gap, target: '`first`', reason: 'Missing input.' },
          { ...gap, target: '`second`', reason: 'Missing output.' },
          { ...cycle, action_name: 'Pagination', reason: 'No limit.' },
          { ...cycle, action_name: 'Branching', reason: 'Different condition.' },
        ],
        further_actions: [],
      },
    });
    const report = output.comments[0].message;
    expect(report).toContain(
      '#### 1. Prepare message\n\n**Workflow step:** `first`\n\nMissing input.\n\n**Workflow step:** `second`\n\nMissing output.'
    );
    expect(report).toContain(
      '#### 2. Pagination\n\nNo limit.\n\n#### 3. Branching\n\nDifferent condition.'
    );
    expect(report.match(/^\| .+$/gm)?.slice(2)).toEqual([
      '| Prepare message | `first`, `second` | Prepares a custom message | 🟡 Partial |',
    ]);
  });
});
