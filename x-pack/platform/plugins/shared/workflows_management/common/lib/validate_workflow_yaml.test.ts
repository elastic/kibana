/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable import/no-nodejs-modules */

import { readFileSync } from 'fs';
import Path from 'path';
import { isWorkflowValidationRuleId } from '@kbn/workflows';
import { z } from '@kbn/zod/v4';
import { createMockWorkflowContextRegistry } from './create_workflow_context_registry.mock';
import { validateWorkflowYaml } from './validate_workflow_yaml';
import { getStepExposure, getWorkflowZodSchema } from '../schema';

jest.mock('../schema', () => ({
  ...jest.requireActual('../schema'),
  getStepExposure: jest.fn(() => 'open'),
}));

const loadExample = (name: string) =>
  readFileSync(Path.join(__dirname, '..', 'examples', name), 'utf8');

describe('validateWorkflowYaml', () => {
  const schema = getWorkflowZodSchema({});

  describe('valid example workflows', () => {
    const examples = [
      { name: 'national_parks.yaml', yaml: loadExample('national_parks.yaml') },
      { name: 'automated_triaging.yaml', yaml: loadExample('automated_triaging.yaml') },
    ];

    examples.forEach(({ name, yaml }) => {
      it(`should return valid for ${name}`, async () => {
        const result = await validateWorkflowYaml(yaml, schema);
        expect(result.valid).toBe(true);
        expect(result.diagnostics).toEqual([]);
      });
    });
  });

  describe('yaml syntax errors', () => {
    it('should detect invalid YAML syntax', async () => {
      const result = await validateWorkflowYaml(':\n  invalid: [unclosed', schema);

      expect(result.valid).toBe(false);
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0].source).toBe('yaml-syntax');
    });

    it('should detect completely malformed YAML', async () => {
      const result = await validateWorkflowYaml('{{{{', schema);

      expect(result.valid).toBe(false);
      expect(result.diagnostics.some((d) => d.source === 'yaml-syntax')).toBe(true);
    });
  });

  describe('schema validation errors', () => {
    it('should detect missing required name field', async () => {
      const yaml = `
version: '1'
enabled: true
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      expect(result.diagnostics.some((d) => d.source === 'schema')).toBe(true);
    });

    it('should provide an actionable message for an empty steps array', async () => {
      const yaml = `
version: '1'
name: Test
triggers:
  - type: manual
steps: []
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          message: 'No steps found. Add at least one step.',
          path: ['steps'],
          ruleId: 'schemaViolation',
          source: 'schema',
        }),
      ]);
    });

    it('should detect invalid step type', async () => {
      const yaml = `
version: '1'
name: Test
triggers:
  - type: manual
steps:
  - name: step1
    type: nonexistent_connector_type_xyz
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      expect(result.diagnostics.some((d) => d.source === 'schema')).toBe(true);
    });

    it('should provide path information in schema errors', async () => {
      const yaml = `
version: '1'
name: Test
triggers:
  - type: manual
steps:
  - name: step1
    type: nonexistent_connector_type_xyz
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schema);

      const schemaErrors = result.diagnostics.filter((d) => d.source === 'schema');
      expect(schemaErrors.length).toBeGreaterThan(0);
    });
  });

  describe('step name uniqueness', () => {
    it('should detect duplicate step names', async () => {
      const yaml = `
version: '1'
name: Duplicate Steps Test
triggers:
  - type: manual
steps:
  - name: my_step
    type: console
    with:
      message: first
  - name: my_step
    type: console
    with:
      message: second
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      const stepNameErrors = result.diagnostics.filter((d) => d.source === 'step-name');
      expect(stepNameErrors.length).toBeGreaterThan(0);
      expect(stepNameErrors[0].message).toContain('my_step');
    });

    it('should allow unique step names', async () => {
      const yaml = `
version: '1'
name: Unique Steps Test
triggers:
  - type: manual
steps:
  - name: step_one
    type: console
    with:
      message: first
  - name: step_two
    type: console
    with:
      message: second
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics.filter((d) => d.source === 'step-name')).toHaveLength(0);
    });
  });

  describe('liquid template errors', () => {
    it('should detect unclosed liquid expressions', async () => {
      const yaml = `
version: '1'
name: Liquid Error Test
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: "{{ unclosed"
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      expect(result.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'liquid', ruleId: 'liquidSyntaxError' }),
        ])
      );
    });

    it('should not flag valid liquid templates', async () => {
      const yaml = `
version: '1'
name: Valid Liquid Test
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: "Hello {{ name }}"
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.diagnostics.filter((d) => d.source === 'liquid')).toHaveLength(0);
    });

    it('should not flag liquid expressions inside YAML comment lines', async () => {
      const yaml = `
version: '1'
name: Comment Liquid Test
# This comment has {{ steps.foo.output | json }}
triggers:
  - type: manual
steps:
  # {{ some_commented_variable }}
  - name: step1
    type: console
    with:
      message: "Hello world"
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics.filter((d) => d.source === 'liquid')).toHaveLength(0);
    });

    it('should not flag invalid liquid inside YAML comment lines', async () => {
      const yaml = `
version: '1'
name: Comment Invalid Liquid Test
# {{ unclosed
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: "Hello world"
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.diagnostics.filter((d) => d.source === 'liquid')).toHaveLength(0);
    });

    it('should not flag liquid expressions inside inline YAML comments', async () => {
      const yaml = `
version: '1'
name: Inline Comment Liquid Test
triggers:
  - type: manual
steps:
  - name: step1
    type: console  # was {{ steps.old.output | unknownFilter }}
    with:
      message: "Hello world" # {{ unclosed
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics.filter((d) => d.source === 'liquid')).toHaveLength(0);
    });
  });

  describe('trigger validation', () => {
    const customTriggerId = 'custom-trigger';
    const schemaWithCustomTrigger = getWorkflowZodSchema({}, [customTriggerId]);
    const triggerDefinitions = [
      {
        id: customTriggerId,
        eventSchema: z.object({
          severity: z.string(),
          host: z.string(),
        }),
      },
    ];

    it('should pass when a custom trigger has a valid KQL condition', async () => {
      const yaml = `
version: '1'
name: Valid Trigger Condition
triggers:
  - type: ${customTriggerId}
    on:
      condition: "event.severity: critical"
steps:
  - name: step1
    type: console
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schemaWithCustomTrigger, {
        triggerDefinitions,
      });

      expect(result.valid).toBe(true);
      expect(result.diagnostics.filter((d) => d.source === 'trigger')).toHaveLength(0);
    });

    it('should detect an invalid KQL condition in a custom trigger', async () => {
      const yaml = `
version: '1'
name: Invalid Trigger Condition
triggers:
  - type: ${customTriggerId}
    on:
      condition: "event.unknown_field: value"
steps:
  - name: step1
    type: console
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schemaWithCustomTrigger, {
        triggerDefinitions,
      });

      expect(result.valid).toBe(false);
      const triggerErrors = result.diagnostics.filter((d) => d.source === 'trigger');
      expect(triggerErrors.length).toBeGreaterThan(0);
      expect(triggerErrors).toEqual(
        expect.arrayContaining([expect.objectContaining({ ruleId: 'invalidTriggerCondition' })])
      );
    });

    it('should skip trigger validation when no triggerDefinitions are provided', async () => {
      const yaml = `
version: '1'
name: No Trigger Defs
triggers:
  - type: ${customTriggerId}
    on:
      condition: "event.unknown_field: value"
steps:
  - name: step1
    type: console
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schemaWithCustomTrigger);

      const triggerErrors = result.diagnostics.filter((d) => d.source === 'trigger');
      expect(triggerErrors).toHaveLength(0);
    });

    it('should not validate conditions on built-in trigger types', async () => {
      const yaml = `
version: '1'
name: Built-in Trigger
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schema, { triggerDefinitions });

      expect(result.valid).toBe(true);
      expect(result.diagnostics.filter((d) => d.source === 'trigger')).toHaveLength(0);
    });
  });

  describe('connector-id on requiresConnectorId triggers', () => {
    const connectorEventTriggerId = 'example.connector_event';
    const schemaRequiringConnectorId = getWorkflowZodSchema({}, [
      { id: connectorEventTriggerId, requiresConnectorId: true },
    ]);

    const workflowYaml = (triggerBlock: string) => `
version: '1'
name: Connector Event Trigger
triggers:
  - ${triggerBlock}
steps:
  - name: step1
    type: console
    with:
      message: hello
`;

    it('should pass when connector-id is present', async () => {
      const result = await validateWorkflowYaml(
        workflowYaml(`type: ${connectorEventTriggerId}\n    connector-id: webhook-1`),
        schemaRequiringConnectorId
      );

      expect(result.valid).toBe(true);
    });

    it('should fail when connector-id is missing', async () => {
      const result = await validateWorkflowYaml(
        workflowYaml(`type: ${connectorEventTriggerId}`),
        schemaRequiringConnectorId
      );

      expect(result.valid).toBe(false);
      expect(result.diagnostics.some((d) => d.source === 'schema')).toBe(true);
      expect(result.diagnostics.some((d) => d.message.includes('connector-id'))).toBe(true);
    });

    it('should fail when connector-id is empty', async () => {
      const result = await validateWorkflowYaml(
        workflowYaml(`type: ${connectorEventTriggerId}\n    connector-id: ""`),
        schemaRequiringConnectorId
      );

      expect(result.valid).toBe(false);
      expect(result.diagnostics.some((d) => d.source === 'schema')).toBe(true);
    });
  });

  describe('graph build validation', () => {
    it('rejects nested flow-control inside a parallel branch (nested parallel)', async () => {
      // The schema accepts this, but compiling to an execution graph fails because
      // a parallel branch body must be straight-line. Without graph validation the
      // workflow would pass as valid and crash the run task later.
      const yaml = `
version: '1'
name: Nested Parallel
enabled: true
triggers:
  - type: manual
steps:
  - name: outer
    type: parallel
    foreach: "{{ [1,2] }}"
    steps:
      - name: inner
        type: parallel
        foreach: "{{ [3,4] }}"
        steps:
          - name: leaf
            type: console
            with:
              message: leaf
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      const graphErrors = result.diagnostics.filter((d) => d.source === 'graph');
      expect(graphErrors.length).toBeGreaterThan(0);
      expect(graphErrors[0].message).toMatch(/parallel/i);
    });

    it('rejects an if inside a parallel branch body', async () => {
      const yaml = `
version: '1'
name: If In Branch
enabled: true
triggers:
  - type: manual
steps:
  - name: fan_out
    type: parallel
    foreach: "{{ [1,2] }}"
    steps:
      - name: maybe
        type: if
        condition: "{{ true }}"
        steps:
          - name: yes_branch
            type: console
            with:
              message: yes
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      expect(result.diagnostics.some((d) => d.source === 'graph')).toBe(true);
    });

    it('accepts a straight-line parallel branch body', async () => {
      const yaml = `
version: '1'
name: Valid Parallel
enabled: true
triggers:
  - type: manual
steps:
  - name: fan_out
    type: parallel
    foreach: "{{ [1,2] }}"
    steps:
      - name: work
        type: console
        with:
          message: "item {{ foreach.item }}"
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics.filter((d) => d.source === 'graph')).toHaveLength(0);
    });
  });

  describe('multiple error sources', () => {
    it('should collect diagnostics from multiple sources without short-circuiting', async () => {
      const yaml = `
version: '1'
name: Multi Error Test
triggers:
  - type: manual
steps:
  - name: dup
    type: console
    with:
      message: "{{ unclosed"
  - name: dup
    type: console
    with:
      message: ok
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(false);
      const sources = new Set(result.diagnostics.map((d) => d.source));
      expect(sources.size).toBeGreaterThanOrEqual(2);
    });
  });

  describe('response shape', () => {
    it('should return valid=true with empty diagnostics for valid YAML', async () => {
      const yaml = `
version: '1'
name: Simple Valid
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: hello
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
      expect(result.parsedWorkflow).toBeDefined();
    });

    it('should include severity, message, and source in each diagnostic', async () => {
      const result = await validateWorkflowYaml('not: valid: yaml: [[[', schema);

      expect(result.valid).toBe(false);
      for (const diag of result.diagnostics) {
        expect(diag).toHaveProperty('severity');
        expect(diag).toHaveProperty('message');
        expect(diag).toHaveProperty('source');
        expect(typeof diag.message).toBe('string');
        expect(diag.message.length).toBeGreaterThan(0);
      }
    });
  });

  describe('rule IDs', () => {
    it('tags every diagnostic with a registered rule ID', async () => {
      const result = await validateWorkflowYaml('not: valid: yaml: [[[', schema);

      expect(result.diagnostics.length).toBeGreaterThan(0);
      for (const diag of result.diagnostics) {
        expect(isWorkflowValidationRuleId(diag.ruleId)).toBe(true);
      }
    });

    it('identifies a syntax error by rule ID rather than by message', async () => {
      const result = await validateWorkflowYaml('not: valid: yaml: [[[', schema);

      expect(result.diagnostics.map((diag) => diag.ruleId)).toContain('yamlSyntaxError');
    });

    it('identifies a schema violation by rule ID', async () => {
      const result = await validateWorkflowYaml(
        `enabled: true
triggers:
  - type: manual
steps:
  - name: first
    type: console
    with:
      message: hello`,
        schema
      );

      expect(result.valid).toBe(false);
      expect(result.diagnostics.map((diag) => diag.ruleId)).toContain('schemaViolation');
    });

    it('identifies duplicate step names by rule ID', async () => {
      const result = await validateWorkflowYaml(
        `name: duplicate-steps
enabled: true
triggers:
  - type: manual
steps:
  - name: same
    type: console
    with:
      message: one
  - name: same
    type: console
    with:
      message: two`,
        schema
      );

      expect(result.diagnostics.map((diag) => diag.ruleId)).toContain('duplicateStepName');
    });

    describe('sections', () => {
      const yamlWith = (steps: string) => `name: sections
enabled: true
triggers:
  - type: manual
steps:
${steps}`;

      it('accepts sections, including empty ones and a skeleton made only of sections', async () => {
        const result = await validateWorkflowYaml(
          yamlWith(`  - name: ingest
    type: section
    title: Ingest
    steps:
      - name: fetch
        type: console
        with:
          message: hi
  - name: later
    type: section
    steps: []`),
          schema
        );

        expect(result.diagnostics.map((diag) => diag.ruleId)).not.toContain('nestedSection');
        expect(result.valid).toBe(true);
      });

      it('rejects a section inside a section, even through a branch', async () => {
        const result = await validateWorkflowYaml(
          yamlWith(`  - name: outer
    type: section
    steps:
      - name: gate
        type: if
        condition: 'a : b'
        steps:
          - name: inner
            type: section
            steps: []`),
          schema
        );

        expect(result.valid).toBe(false);
        expect(result.diagnostics).toContainEqual(
          expect.objectContaining({
            severity: 'error',
            ruleId: 'nestedSection',
            message: 'Section "inner" is inside section "outer". Sections cannot be nested.',
          })
        );
      });

      it('rejects `if` on a section', async () => {
        const result = await validateWorkflowYaml(
          yamlWith(`  - name: guarded
    type: section
    if: 'a : b'
    steps: []`),
          schema
        );

        expect(result.valid).toBe(false);
      });
    });
  });

  describe('ignored kibana fetcher setting', () => {
    it('warns without invalidating kibana.request workflows that still set fetcher', async () => {
      const yaml = `
version: '1'
name: kibana-fetcher
enabled: true
triggers:
  - type: manual
steps:
  - name: status
    type: kibana.request
    with:
      method: GET
      path: /api/status
      fetcher:
        skip_ssl_verification: true
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          severity: 'warning',
          ruleId: 'ignoredFetcherSetting',
          message: expect.stringContaining('fetcher'),
          path: ['steps', 0, 'with', 'fetcher'],
        }),
      ]);
    });

    it('warns on generated kibana.* fetcher settings', async () => {
      const yaml = `
version: '1'
name: kibana-generated-fetcher
enabled: true
triggers:
  - type: manual
steps:
  - name: get-case
    type: kibana.getCase
    with:
      caseId: test-case
      fetcher:
        skip_ssl_verification: true
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.diagnostics.some((diag) => diag.ruleId === 'ignoredFetcherSetting')).toBe(true);
    });

    it('does not warn on http connector fetcher settings', async () => {
      const yaml = `
version: '1'
name: http-fetcher
enabled: true
triggers:
  - type: manual
steps:
  - name: ping
    type: http
    with:
      url: https://example.com
      fetcher:
        skip_ssl_verification: true
`;
      const result = await validateWorkflowYaml(yaml, schema);
      expect(result.diagnostics.some((diag) => diag.ruleId === 'ignoredFetcherSetting')).toBe(
        false
      );
    });
  });

  describe('deprecated settings.timezone', () => {
    const buildYaml = (settings: string) => `
version: '1'
name: timezone-setting
enabled: true
${settings}
triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: hi
`;

    it('warns without invalidating a workflow that still sets settings.timezone', async () => {
      const result = await validateWorkflowYaml(
        buildYaml('settings:\n  timezone: Europe/Rome'),
        schema
      );

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          severity: 'warning',
          ruleId: 'ignoredTimezoneSetting',
          message: expect.stringContaining('tzid'),
          path: ['settings', 'timezone'],
        }),
      ]);
    });

    it('does not warn when settings.timezone is absent', async () => {
      const result = await validateWorkflowYaml(buildYaml('settings:\n  timeout: 5m'), schema);

      expect(result.diagnostics.some((diag) => diag.ruleId === 'ignoredTimezoneSetting')).toBe(
        false
      );
    });
  });

  describe('step exposure', () => {
    // `wait` stands for an internal step, and `console` for a managed-only one used in two nested steps.
    const yaml = `
version: '1'
name: exposure
triggers:
  - type: manual
steps:
  - name: pause
    type: wait
    with:
      duration: 1s
  - name: loop
    type: foreach
    foreach: "{{ inputs.items }}"
    steps:
      - name: first
        type: console
        with:
          message: one
      - name: second
        type: console
        with:
          message: two
`;

    beforeEach(() => {
      jest.mocked(getStepExposure).mockImplementation((stepType: string) => {
        if (stepType === 'console') return 'managed_only';
        if (stepType === 'wait') return 'internal';
        return 'open';
      });
    });

    afterEach(() => {
      jest.mocked(getStepExposure).mockImplementation(() => 'open');
    });

    it('reports each managed-only step type once, nested steps included, in a workflow that is not managed', async () => {
      const result = await validateWorkflowYaml(yaml, schema, { isManaged: false });

      expect(result.valid).toBe(false);
      expect(result.diagnostics).toEqual([
        {
          severity: 'error',
          message:
            'Step type "console" is an internal step and can\'t be used in custom workflows.',
          source: 'step-exposure',
          ruleId: 'managedOnlyStepType',
        },
      ]);
    });

    it('reports managed-only steps in the workflow-level failure fallback', async () => {
      const fallbackYaml = `
version: '1'
name: exposure
settings:
  on-failure:
    fallback:
      - name: notify
        type: console
        with:
          message: failed
triggers:
  - type: manual
steps:
  - name: pause
    type: wait
    with:
      duration: 1s
`;

      const result = await validateWorkflowYaml(fallbackYaml, schema, { isManaged: false });

      expect(result.valid).toBe(false);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          message:
            'Step type "console" is an internal step and can\'t be used in custom workflows.',
          ruleId: 'managedOnlyStepType',
        }),
      ]);
    });

    it('accepts managed-only steps in a managed workflow', async () => {
      const result = await validateWorkflowYaml(yaml, schema, { isManaged: true });

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
    });

    it('does not check step exposure when the caller does not say whether the workflow is managed', async () => {
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
    });
  });

  describe('esql rules', () => {
    const esqlYaml = (query: string) =>
      [
        'name: esql',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: search',
        '    type: elasticsearch.esql.query',
        '    with:',
        `      query: "${query}"`,
        '',
      ].join('\n');

    it('does not run ES|QL rules unless callbacks are passed', async () => {
      const result = await validateWorkflowYaml(esqlYaml('FROM logs-* | WHERE'), schema);
      expect(result.valid).toBe(true);
      expect(result.diagnostics.filter(({ source }) => source === 'esql')).toEqual([]);
    });

    it('emits esql diagnostics and marks the result invalid when callbacks are passed', async () => {
      const result = await validateWorkflowYaml(esqlYaml('FROM logs-* | WHERE'), schema, {
        esqlCallbacks: {},
      });
      expect(result.valid).toBe(false);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          source: 'esql',
          ruleId: 'esqlDiagnostic',
          path: ['steps', 0, 'with', 'query'],
        }),
      ]);
    });
  });

  describe('kibana steps', () => {
    const closeAlertsYaml = (reason: string, conflicts = 'proceed') => `
version: '1'
name: Test
triggers:
  - type: manual
    inputs:
      properties:
        reason:
          type: string
      required:
        - reason
steps:
  - name: close_alerts
    type: kibana.SetAlertsStatus
    with:
      status: closed
      reason: ${reason}
      conflicts: ${conflicts}
      query:
        bool:
          filter:
            - ids:
                values: ["a"]
`;

    it('does not report a templated enum inside the SetAlertsStatus union', async () => {
      const result = await validateWorkflowYaml(closeAlertsYaml('"{{ inputs.reason }}"'), schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
    });

    // The union issue lands on `with` itself, so these pin that path and the union message.
    const unionIssue = expect.objectContaining({
      source: 'schema',
      path: ['steps', 0, 'with'],
      message: expect.stringContaining('with must be one of'),
    });

    it('still reports a concrete reason that SetAlertsStatus does not accept', async () => {
      const result = await validateWorkflowYaml(closeAlertsYaml('not_a_reason'), schema);

      expect(result.diagnostics).toEqual(expect.arrayContaining([unionIssue]));
    });

    it('still reports a wrong sibling when the reason is a template', async () => {
      const result = await validateWorkflowYaml(
        closeAlertsYaml('"{{ inputs.reason }}"', 'bogus'),
        schema
      );

      expect(result.diagnostics).toEqual(expect.arrayContaining([unionIssue]));
    });

    it('reports a kibana.request whose request is nested under with.request', async () => {
      const yaml = `
version: '1'
name: Test
triggers:
  - type: manual
steps:
  - name: read
    type: kibana.request
    with:
      request:
        method: GET
        path: /api/status
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'schema', path: ['steps', 0, 'with', 'path'] }),
        ])
      );
    });

    it('accepts a kibana.request with method and path directly under with', async () => {
      const yaml = `
version: '1'
name: Test
triggers:
  - type: manual
steps:
  - name: read
    type: kibana.request
    with:
      method: GET
      path: /api/status
      headers:
        elastic-api-version: "1"
`;
      const result = await validateWorkflowYaml(yaml, schema);

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
    });
  });

  describe('secrets', () => {
    // This schema has no http step, which an extension registers, so the secret is misplaced.
    const yamlWithSecret = `
version: '1'
name: Secrets
triggers:
  - type: manual
steps:
  - name: log
    type: console
    foreach: "{{ secrets.list }}"
    with:
      message: "{{ secrets.token }}"
`;
    const validate = (secretsEnabled: boolean) =>
      validateWorkflowYaml(yamlWithSecret, schema, {
        secretsEnabled,
        variableValidationRegistry: createMockWorkflowContextRegistry(),
      });

    it('checks the secret rules, and not secrets as variables, while secrets are enabled', async () => {
      const { valid, diagnostics } = await validate(true);

      expect(valid).toBe(false);
      expect(diagnostics).toEqual([
        expect.objectContaining({ ruleId: 'secretMisplaced', path: ['steps', 0, 'foreach'] }),
        {
          severity: 'error',
          source: 'secrets',
          ruleId: 'secretMisplaced',
          path: ['steps', 0, 'with', 'message'],
          message: expect.stringContaining('Found in step "log" (console).'),
        },
      ]);
    });

    it('checks secrets as any other variable while secrets are disabled', async () => {
      const { diagnostics } = await validate(false);

      expect(diagnostics).toEqual([
        expect.objectContaining({ source: 'variable', ruleId: 'foreachItemRuntimeType' }),
        expect.objectContaining({ source: 'variable', ruleId: 'invalidVariableReference' }),
      ]);
    });
  });

  describe('settings.run_as mode guard', () => {
    it.each(['owner', 'initiator', ' OWNER '] as const)(
      'reports runAsModeUnavailable for settings.run_as: %s when checkRunAsModeAvailability is enabled',
      async (runAs) => {
        const yaml = `
version: '1'
name: Test
settings:
  run_as: "${runAs}"
triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: hi
`;
        const result = await validateWorkflowYaml(yaml, schema, {
          checkRunAsModeAvailability: true,
        });

        expect(result.valid).toBe(false);
        expect(result.diagnostics).toContainEqual(
          expect.objectContaining({
            severity: 'error',
            ruleId: 'runAsModeUnavailable',
            path: ['settings', 'run_as'],
          })
        );
      }
    );

    it('keeps service account ids valid', async () => {
      const yaml = `
version: '1'
name: Test
settings:
  run_as: kibana/workflow-sa
triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: hi
`;
      const result = await validateWorkflowYaml(yaml, schema, {
        checkRunAsModeAvailability: true,
      });

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
    });

    it('reports serviceAccountNotFound when lookupServiceAccount returns not_found', async () => {
      const yaml = `
version: '1'
name: Test
settings:
  run_as: missing-sa
triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: hi
`;
      const result = await validateWorkflowYaml(yaml, schema, {
        checkRunAsModeAvailability: true,
        lookupServiceAccount: async () => ({ status: 'not_found' }),
      });

      expect(result.valid).toBe(false);
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          ruleId: 'serviceAccountNotFound',
          source: 'service-account-validation',
          path: ['settings', 'run_as'],
        })
      );
    });

    it('reports serviceAccountUnavailable warning when account is disabled or not assumable', async () => {
      const yaml = `
version: '1'
name: Test
settings:
  run_as: disabled-sa
triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: hi
`;
      const result = await validateWorkflowYaml(yaml, schema, {
        checkRunAsModeAvailability: true,
        lookupServiceAccount: async () => ({
          status: 'found',
          account: { name: 'Disabled SA', enabled: false, assumable: true },
        }),
      });

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          severity: 'warning',
          ruleId: 'serviceAccountUnavailable',
          source: 'service-account-validation',
          path: ['settings', 'run_as'],
        })
      );
    });

    it('reports serviceAccountLookupFailed warning when lookupServiceAccount returns error', async () => {
      const yaml = `
version: '1'
name: Test
settings:
  run_as: kibana/nonexistent
triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: hi
`;
      const result = await validateWorkflowYaml(yaml, schema, {
        checkRunAsModeAvailability: true,
        lookupServiceAccount: async () => ({ status: 'error' }),
      });

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          severity: 'warning',
          ruleId: 'serviceAccountLookupFailed',
          source: 'service-account-validation',
          path: ['settings', 'run_as'],
        })
      );
    });

    it('skips lookupServiceAccount for unavailable run_as modes', async () => {
      const lookupServiceAccount = jest.fn();
      const yaml = `
version: '1'
name: Test
settings:
  run_as: owner
triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: hi
`;
      const result = await validateWorkflowYaml(yaml, schema, {
        checkRunAsModeAvailability: true,
        lookupServiceAccount,
      });

      expect(lookupServiceAccount).not.toHaveBeenCalled();
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ ruleId: 'runAsModeUnavailable', severity: 'error' })
      );
    });
  });
});
