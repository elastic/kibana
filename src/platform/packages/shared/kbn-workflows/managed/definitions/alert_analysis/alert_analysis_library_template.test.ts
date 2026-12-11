/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { SECURITY_ALERT_ANALYSIS_WORKFLOW } from '.';
import { createWorkflowLiquidEngine } from '../../../common/utils';
import { WorkflowSchema } from '../../../spec/schema';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

/**
 * The library copy of the alert analysis workflow. The same file is published to the workflow
 * library (`elastic/workflows`, `library/workflows/alert-analysis/alert-analysis.yaml`), so what
 * these tests check is what a customer installs. The steps are checked against the original in
 * `alert_analysis_copies_parity.test.ts`.
 */
const TEMPLATE_FILE = 'alert_analysis_library_template.yaml';
const getTemplateYaml = (): string => readManagedWorkflowYaml(__dirname, TEMPLATE_FILE);

type Step = Record<string, unknown> & { name: string; steps?: Step[] };

interface InstallField {
  name: string;
  inputType: string;
  default?: string | number | boolean;
}

const asRecord = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

const getMetadata = (): Record<string, unknown> & { install: { form: InstallField[] } } =>
  parse(getTemplateYaml())['template-metadata'];

/**
 * Installs the template the way the library does: the metadata block is dropped and each
 * `__install__.<name>` becomes the submitted value, or the field's default. A JSON scalar is valid
 * YAML, so a value keeps its type. The library's own installer checks the same template in the
 * `elastic/workflows` pull request.
 */
const install = (values: Record<string, unknown> = {}): Record<string, unknown> => {
  const fields = getMetadata().install.form;
  const body = getTemplateYaml().replace(
    /__install__\.([a-zA-Z0-9_-]+)/g,
    (_match, name: string) => {
      const field = fields.find((candidate) => candidate.name === name);
      if (!field) throw new Error(`__install__.${name} is not declared in the install form`);
      return JSON.stringify(name in values ? values[name] : field.default);
    }
  );
  const { 'template-metadata': _metadata, ...workflow } = parse(body);
  return workflow;
};

describe('alert analysis workflow library template', () => {
  it('is a valid library template for the security solution from 9.7', () => {
    expect(getMetadata()).toMatchObject({
      slug: 'alert-analysis',
      version: '1.0.0',
      availability: '>=9.7.0',
      solutions: ['security'],
      categories: ['detection', 'ai-agent'],
    });
    // The fields that the library requires on every template.
    expect(getMetadata()).toEqual(
      expect.objectContaining({
        name: expect.any(String),
        description: expect.any(String),
      })
    );
  });

  describe('is a standalone workflow', () => {
    // A copy that a customer owns must not need anything that only exists in an AlertZero
    // install: its plugin, workflows, settings, feature ids or routes. It also must not read the
    // Alert Analysis settings or routes that the removal deletes.
    it.each([
      ['the AlertZero plugin or its workflows', /alertzero/i],
      ['the Alert Triage worker', /worker/i],
      ['the worker call flag', /calledByWorker/],
      ['an Investigation conversation', /investigation/i],
      ['the Alert Analysis settings or routes', /alert_analysis_workflow|uiSettings/],
      ['a Kibana internal route of the security solution', /internal\/security_solution/],
      ['a model feature registry id', /connector-id-by-feature/],
      ['a managed workflow id', /system-security/],
      ['run inputs, which a rule action cannot pass', /\binputs\./],
    ])('does not refer to %s', (_label, pattern) => {
      expect(getTemplateYaml()).not.toMatch(pattern);
    });

    it('runs from the alert trigger only', () => {
      const { triggers } = parse(getTemplateYaml());

      expect(triggers).toEqual([{ type: 'alert' }]);
    });

    it('emits only the output that a rule-attached run fills', () => {
      const { outputs } = parse(getTemplateYaml());

      expect(outputs.required.sort()).toEqual(
        ['agent_id', 'auto_closed_ids', 'connector_id', 'conversation_ids'].sort()
      );
      expect(Object.keys(outputs.properties).sort()).toEqual(outputs.required.sort());
    });
  });

  describe('install form', () => {
    // These field names and defaults are the contract of the template. A caller that installs it
    // with values (for example one that copies the settings of a space) fills them by name, and a
    // rename silently leaves the value out.
    // Auto-close is off by default, unlike the standalone setting: a user who installs the template
    // without reading the form must not have alerts closed. A migration copies the old values.
    it('declares the fields and types of the standalone settings, with auto-close off by default', () => {
      expect(
        getMetadata().install.form.map(({ name, inputType, default: value }) => ({
          name,
          inputType,
          value,
        }))
      ).toEqual([
        { name: 'use-prompt', inputType: 'boolean', value: false },
        { name: 'connector-id', inputType: 'text', value: '' },
        { name: 'agent-id', inputType: 'text', value: 'elastic-ai-agent' },
        { name: 'create-conversation', inputType: 'boolean', value: true },
        { name: 'auto-close-enabled', inputType: 'boolean', value: false },
        { name: 'auto-close-min-threshold', inputType: 'number', value: 0.85 },
        { name: 'auto-close-max-threshold', inputType: 'number', value: 1 },
        { name: 'tag-prefix', inputType: 'text', value: 'alert-analysis' },
      ]);
    });

    it('uses every declared field, and declares every field that the body uses', () => {
      const raw = getTemplateYaml();
      const declared = getMetadata()
        .install.form.map(({ name }) => name)
        .sort();
      const body = raw.slice(raw.indexOf('\nname: "Alert Analysis"'));
      const used = [
        ...new Set([...body.matchAll(/__install__\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1])),
      ];

      expect(used.sort()).toEqual(declared);
    });

    it('installs with the defaults as a workflow that passes the workflow schema', () => {
      const rendered = install();

      expect(WorkflowSchema.safeParse(rendered).success).toBe(true);
      expect(rendered['template-metadata']).toBeUndefined();
      expect(rendered.consts).toMatchObject({
        use_prompt: false,
        connector_id: '',
        agent_id: 'elastic-ai-agent',
        create_conversation: true,
        auto_close_enabled: false,
        auto_close_confidence_score_min_threshold: 0.85,
        auto_close_confidence_score_max_threshold: 1,
        tag_prefix: 'alert-analysis',
      });
    });

    it('installs the values that the user submits, with their types', () => {
      const rendered = install({
        'use-prompt': true,
        'connector-id': 'My connector',
        'auto-close-enabled': true,
        'auto-close-min-threshold': 0.9,
        'tag-prefix': 'custom-aa',
      });

      expect(rendered.consts).toMatchObject({
        use_prompt: true,
        connector_id: 'My connector',
        auto_close_enabled: true,
        auto_close_confidence_score_min_threshold: 0.9,
        tag_prefix: 'custom-aa',
      });
    });
  });

  describe('configuration', () => {
    it('keeps every constant of the original, except the Worker reply field', () => {
      const original = parse(SECURITY_ALERT_ANALYSIS_WORKFLOW.yaml).consts;
      const copy = parse(getTemplateYaml()).consts;
      const { batch_reply_schema: originalSchema, ...originalRest } = original;
      const { batch_reply_schema: copySchema, ...copyRest } = copy;

      expect(copyRest).toMatchObject(originalRest);
      // The only difference in the reply schema is the optional summary that only the Worker asked for.
      const { batch_summary: _summary, ...originalProperties } = originalSchema.properties;
      expect(copySchema).toEqual({ ...originalSchema, properties: originalProperties });
    });

    it('adds only the constants that the install form fills', () => {
      const original = parse(SECURITY_ALERT_ANALYSIS_WORKFLOW.yaml).consts;
      const copy = parse(getTemplateYaml()).consts;
      const added = Object.keys(copy).filter((key) => !(key in original));

      expect(added.sort()).toEqual(
        [
          'agent_id',
          'auto_close_confidence_score_max_threshold',
          'auto_close_confidence_score_min_threshold',
          'auto_close_enabled',
          'connector_id',
          'create_conversation',
          'tag_prefix',
          'use_prompt',
        ].sort()
      );
    });
  });

  describe('fails before it writes anything when the agent path has no agent', () => {
    const { steps } = parse(getTemplateYaml()) as { steps: Step[] };
    const [guard] = steps;
    const engine = createWorkflowLiquidEngine();
    const condition = String(guard.condition);
    const failsFor = (consts: Record<string, unknown>): unknown =>
      engine.evalValueSync(
        condition.slice(condition.indexOf('{{') + 2, condition.lastIndexOf('}}')).trim(),
        {
          consts,
        }
      );

    it('runs the check first, before any step that reads or writes', () => {
      expect(guard.name).toBe('require_model_configuration');
      expect(guard.steps?.map(({ type }) => type)).toEqual(['workflow.fail']);
    });

    it('names the missing value in the error', () => {
      const [fail] = guard.steps ?? [];

      expect(asRecord(fail.with).message).toMatch(/consts\.agent_id/);
    });

    it.each([
      ['the agent path with no agent id', { use_prompt: false, agent_id: '' }, true],
      ['the agent path with an agent id', { use_prompt: false, agent_id: 'my-agent' }, false],
      ['the prompt path with no agent id', { use_prompt: true, agent_id: '' }, false],
      ['the prompt path with an agent id', { use_prompt: true, agent_id: 'my-agent' }, false],
    ])('%s', (_label, consts, fails) => {
      expect(failsFor(consts)).toBe(fails);
    });
  });
});
