/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument } from 'yaml';
import { monaco } from '@kbn/code-editor';

const structuralResult: YamlValidationResult = {
  id: 'structural-error',
  owner: 'variable-validation',
  ruleId: 'invalidVariableReference',
  severity: 'error',
  message: 'Structural error',
  startLineNumber: 1,
  startColumn: 1,
  endLineNumber: 1,
  endColumn: 2,
  hoverMessage: null,
  afterMessage: null,
};

const connectorResult: YamlValidationResult = {
  id: 'connector-error',
  owner: 'connector-id-validation',
  ruleId: 'connectorNotFound',
  severity: 'error',
  message: 'Missing connector',
  startLineNumber: 2,
  startColumn: 1,
  endLineNumber: 2,
  endColumn: 2,
  hoverMessage: null,
  afterMessage: null,
};

const graphResult: YamlValidationResult = {
  id: 'graph-error',
  owner: 'graph-build-validation',
  ruleId: 'graphBuildError',
  severity: 'error',
  message: 'Graph build failed',
  startLineNumber: 3,
  startColumn: 1,
  endLineNumber: 3,
  endColumn: 2,
  hoverMessage: null,
  afterMessage: null,
};

const schemaRefinementResult: YamlValidationResult = {
  id: 'schema-refinement-error',
  owner: 'schema-refinement-validation',
  ruleId: 'schemaViolation',
  severity: 'error',
  message: 'Refinement failed',
  startLineNumber: 7,
  startColumn: 1,
  endLineNumber: 7,
  endColumn: 2,
  hoverMessage: null,
  afterMessage: null,
};

const workflowInputResult: YamlValidationResult = {
  id: 'workflow-input-error',
  owner: 'workflow-inputs-validation',
  ruleId: 'unknownInputKey',
  severity: 'error',
  message: 'Invalid workflow input',
  startLineNumber: 5,
  startColumn: 1,
  endLineNumber: 5,
  endColumn: 2,
  hoverMessage: null,
  afterMessage: null,
};

const stepPropertyResult: YamlValidationResult = {
  id: 'step-property-error',
  owner: 'step-property-validation',
  ruleId: 'invalidStepProperty',
  severity: 'error',
  message: 'Invalid step property',
  startLineNumber: 4,
  startColumn: 1,
  endLineNumber: 4,
  endColumn: 2,
  hoverMessage: null,
  afterMessage: null,
};

const esqlResult: YamlValidationResult = {
  id: 'esql-error',
  owner: 'esql-validation',
  ruleId: 'esqlDiagnostic',
  severity: 'error',
  message: 'Invalid ES|QL',
  startLineNumber: 6,
  startColumn: 1,
  endLineNumber: 6,
  endColumn: 2,
  hoverMessage: null,
  afterMessage: null,
};

jest.mock('./run_workflow_yaml_validations', () => ({
  runWorkflowYamlValidations: jest.fn(() => [structuralResult]),
}));

jest.mock('./validate_connector_ids', () => ({
  validateConnectorIds: jest.fn(() => [connectorResult]),
}));

jest.mock('./validate_graph_build', () => ({
  validateGraphBuild: jest.fn(() => [graphResult]),
}));

jest.mock('./validate_schema_refinements', () => ({
  validateSchemaRefinements: jest.fn(() => [schemaRefinementResult]),
}));

jest.mock('./collect_all_step_property_items', () => ({
  collectAllStepPropertyItems: jest.fn(() => []),
}));

jest.mock('./validate_step_properties', () => ({
  validateStepProperties: jest.fn(async () => []),
}));

jest.mock('./validate_workflow_inputs', () => ({
  validateWorkflowInputs: jest.fn(() => [workflowInputResult]),
}));

jest.mock('../../../widgets/workflow_yaml_editor/lib/esql_validation/validate_esql_steps', () => ({
  validateEsqlSteps: jest.fn(async () => [esqlResult]),
}));

import type { YamlValidationResult } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';
import { collectAllStepPropertyItems } from './collect_all_step_property_items';
import { collectFullWorkflowYamlValidationResults } from './collect_full_workflow_yaml_validation_results';
import { runWorkflowYamlValidations } from './run_workflow_yaml_validations';
import { validateConnectorIds } from './validate_connector_ids';
import { validateGraphBuild } from './validate_graph_build';
import { validateSchemaRefinements } from './validate_schema_refinements';
import { validateStepProperties } from './validate_step_properties';
import { validateWorkflowInputs } from './validate_workflow_inputs';
import { createMockWorkflowContextRegistry } from '../../../../common/lib/create_workflow_context_registry.mock';
import type { EditorSecrets } from '../../../entities/secrets';
import { performComputation } from '../../../entities/workflows/store/workflow_detail/utils/computation';
import { validateEsqlSteps } from '../../../widgets/workflow_yaml_editor/lib/esql_validation/validate_esql_steps';

const emptyRegistry = createMockWorkflowContextRegistry();
const workflowZodSchema = z.object({});

const mockValidateEsqlSteps = validateEsqlSteps as jest.Mock;
const mockCollectAllStepPropertyItems = collectAllStepPropertyItems as jest.Mock;
const mockValidateStepProperties = validateStepProperties as jest.Mock;

describe('collectFullWorkflowYamlValidationResults', () => {
  const yaml = [
    'name: test-workflow',
    'steps:',
    '  - name: hello',
    '    type: console',
    '    with:',
    '      message: hello',
  ].join('\n');

  const computed = performComputation(yaml);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    { runAs: 'owner', enabled: true, unavailable: false },
    { runAs: 'initiator', enabled: true, unavailable: false },
    { runAs: 'owner', enabled: false, unavailable: true },
    { runAs: 'initiator', enabled: false, unavailable: true },
    { runAs: 'kibana/reader', enabled: true, unavailable: false },
    { runAs: 'initiator', enabled: true, unavailable: false, trigger: 'scheduled' },
    { runAs: 'initiator', enabled: true, unavailable: false, trigger: 'alert' },
    { runAs: 'initiator', enabled: true, unavailable: false, trigger: 'custom.event' },
  ])(
    'validates $runAs when modes enabled=$enabled and trigger=$trigger',
    async ({ runAs, enabled, unavailable, trigger }) => {
      const yamlString = `${yaml}\ntriggers: [{ type: ${trigger ?? 'manual'} }]\nsettings:\n  run_as: ${runAs}`;
      const model = monaco.editor.createModel(yamlString, 'yaml');
      const lineCounter = new LineCounter();
      const lookupServiceAccount = jest.fn().mockResolvedValue({ status: 'unknown' });
      const results = await collectFullWorkflowYamlValidationResults({
        yamlString,
        model,
        lineCounter,
        yamlDocument: parseDocument(yamlString, { lineCounter }),
        context: {
          registry: emptyRegistry,
          workflowZodSchema,
          isManaged: false,
          connectorTypes: { status: 'ready', value: {} },
          connectorsManagementUrl: 'http://test/connectors',
          workflows: null,
          getPropertyHandler: () => null,
          esqlCallbacks: {},
          runAsModesEnabled: enabled,
          lookupServiceAccount,
        },
      });
      expect(results.filter(({ ruleId }) => ruleId === 'runAsModeUnavailable')).toHaveLength(
        unavailable ? 1 : 0
      );
      expect(lookupServiceAccount).toHaveBeenCalledTimes(runAs === 'kibana/reader' ? 1 : 0);
      model.dispose();
    }
  );

  it('layers contextual validators on top of structural validation', async () => {
    const model = monaco.editor.createModel(yaml, 'yaml');

    const results = await collectFullWorkflowYamlValidationResults({
      yamlString: yaml,
      model,
      yamlDocument: computed.yamlDocument!,
      lineCounter: computed.yamlLineCounter!,
      workflowLookup: computed.workflowLookup,
      workflowGraph: computed.workflowGraph,
      workflowDefinition: computed.workflowDefinition ?? undefined,
      graphBuildError: computed.graphBuildError,
      context: {
        registry: emptyRegistry,
        workflowZodSchema,
        isManaged: false,
        connectorTypes: { status: 'ready', value: {} },
        connectorsManagementUrl: 'http://test/connectors',
        workflows: { workflows: {}, totalWorkflows: 0 },
        getPropertyHandler: () => null,
        esqlCallbacks: {},
      },
    });

    expect(runWorkflowYamlValidations).toHaveBeenCalled();
    expect(validateConnectorIds).toHaveBeenCalled();
    expect(validateGraphBuild).toHaveBeenCalled();
    expect(validateSchemaRefinements).toHaveBeenCalledWith(
      yaml,
      computed.yamlLineCounter,
      workflowZodSchema
    );
    expect(validateWorkflowInputs).toHaveBeenCalled();
    expect(mockValidateEsqlSteps).toHaveBeenCalled();

    expect(results).toEqual(
      expect.arrayContaining([
        structuralResult,
        connectorResult,
        graphResult,
        schemaRefinementResult,
        workflowInputResult,
        esqlResult,
      ])
    );

    model.dispose();
  });

  it.each([
    { label: 'loading', connectorTypes: { status: 'loading' as const } },
    {
      label: 'failed',
      registry: emptyRegistry,
      isManaged: false,
      connectorTypes: { status: 'failed' as const, error: 'Connector request failed' },
    },
  ])('defers connector checks when metadata is $label', async ({ connectorTypes }) => {
    const model = monaco.editor.createModel(yaml, 'yaml');

    const results = await collectFullWorkflowYamlValidationResults({
      yamlString: yaml,
      model,
      yamlDocument: computed.yamlDocument!,
      lineCounter: computed.yamlLineCounter!,
      workflowLookup: computed.workflowLookup,
      workflowGraph: computed.workflowGraph,
      workflowDefinition: computed.workflowDefinition ?? undefined,
      graphBuildError: computed.graphBuildError,
      context: {
        registry: emptyRegistry,
        workflowZodSchema,
        isManaged: false,
        connectorTypes,
        connectorsManagementUrl: 'http://test/connectors',
        workflows: { workflows: {}, totalWorkflows: 0 },
        getPropertyHandler: () => null,
        esqlCallbacks: {},
      },
    });

    expect(validateConnectorIds).not.toHaveBeenCalled();
    expect(results).not.toContain(connectorResult);

    model.dispose();
  });

  it('includes step-property validation when step property items are collected', async () => {
    mockCollectAllStepPropertyItems.mockReturnValueOnce([{ stepId: 'hello' }]);
    mockValidateStepProperties.mockResolvedValueOnce([stepPropertyResult]);

    const model = monaco.editor.createModel(yaml, 'yaml');

    const results = await collectFullWorkflowYamlValidationResults({
      yamlString: yaml,
      model,
      yamlDocument: computed.yamlDocument!,
      lineCounter: computed.yamlLineCounter!,
      workflowLookup: computed.workflowLookup,
      workflowGraph: computed.workflowGraph,
      workflowDefinition: computed.workflowDefinition ?? undefined,
      graphBuildError: computed.graphBuildError,
      context: {
        registry: emptyRegistry,
        workflowZodSchema,
        isManaged: false,
        connectorTypes: { status: 'ready', value: {} },
        connectorsManagementUrl: 'http://test/connectors',
        workflows: { workflows: {}, totalWorkflows: 0 },
        getPropertyHandler: () => null,
        esqlCallbacks: {},
      },
    });

    expect(mockValidateStepProperties).toHaveBeenCalled();
    expect(results).toEqual(expect.arrayContaining([stepPropertyResult]));

    model.dispose();
  });

  it('returns no esql results when validation is aborted', async () => {
    mockValidateEsqlSteps.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));

    const model = monaco.editor.createModel(yaml, 'yaml');
    const abortController = new AbortController();

    const results = await collectFullWorkflowYamlValidationResults({
      yamlString: yaml,
      model,
      yamlDocument: computed.yamlDocument!,
      lineCounter: computed.yamlLineCounter!,
      workflowLookup: computed.workflowLookup,
      workflowGraph: computed.workflowGraph,
      workflowDefinition: computed.workflowDefinition ?? undefined,
      graphBuildError: computed.graphBuildError,
      context: {
        registry: emptyRegistry,
        workflowZodSchema,
        isManaged: false,
        connectorTypes: { status: 'ready', value: {} },
        connectorsManagementUrl: 'http://test/connectors',
        workflows: { workflows: {}, totalWorkflows: 0 },
        getPropertyHandler: () => null,
        esqlCallbacks: {},
        signal: abortController.signal,
      },
    });

    expect(results.some((result) => result.owner === 'esql-validation')).toBe(false);
    expect(results).toEqual(
      expect.arrayContaining([structuralResult, connectorResult, graphResult, workflowInputResult])
    );

    model.dispose();
  });

  it('returns no esql results when validation throws a non-abort error', async () => {
    mockValidateEsqlSteps.mockRejectedValueOnce(new Error('ES|QL region mapping failed'));

    const model = monaco.editor.createModel(yaml, 'yaml');

    const results = await collectFullWorkflowYamlValidationResults({
      yamlString: yaml,
      model,
      yamlDocument: computed.yamlDocument!,
      lineCounter: computed.yamlLineCounter!,
      workflowLookup: computed.workflowLookup,
      workflowGraph: computed.workflowGraph,
      workflowDefinition: computed.workflowDefinition ?? undefined,
      graphBuildError: computed.graphBuildError,
      context: {
        registry: emptyRegistry,
        workflowZodSchema,
        isManaged: false,
        connectorTypes: { status: 'ready', value: {} },
        connectorsManagementUrl: 'http://test/connectors',
        workflows: { workflows: {}, totalWorkflows: 0 },
        getPropertyHandler: () => null,
        esqlCallbacks: {},
      },
    });

    expect(results.some((result) => result.owner === 'esql-validation')).toBe(false);
    expect(results).toEqual(
      expect.arrayContaining([structuralResult, connectorResult, graphResult, workflowInputResult])
    );

    model.dispose();
  });

  describe('secrets', () => {
    // A console step cannot use secrets.
    const yamlWithSecret = yaml.replace('message: hello', 'message: "{{ secrets.token }}"');
    const computedWithSecret = performComputation(yamlWithSecret);

    const collect = async (secrets: EditorSecrets | undefined) => {
      const model = monaco.editor.createModel(yamlWithSecret, 'yaml');
      const results = await collectFullWorkflowYamlValidationResults({
        yamlString: yamlWithSecret,
        model,
        yamlDocument: computedWithSecret.yamlDocument!,
        lineCounter: computedWithSecret.yamlLineCounter!,
        workflowLookup: computedWithSecret.workflowLookup,
        workflowGraph: computedWithSecret.workflowGraph,
        workflowDefinition: computedWithSecret.workflowDefinition ?? undefined,
        graphBuildError: computedWithSecret.graphBuildError,
        context: {
          registry: emptyRegistry,
          workflowZodSchema,
          isManaged: false,
          connectorTypes: { status: 'ready', value: {} },
          connectorsManagementUrl: 'http://test/connectors',
          workflows: { workflows: {}, totalWorkflows: 0 },
          getPropertyHandler: () => null,
          esqlCallbacks: {},
          secrets,
        },
      });
      model.dispose();
      return results;
    };

    it.each([
      { secrets: { list: [] }, secretsEnabled: true, secretRuleIds: ['secretMisplaced'] },
      { secrets: undefined, secretsEnabled: false, secretRuleIds: [] },
    ])(
      'checks secrets only while they are enabled (secretsEnabled=$secretsEnabled)',
      async ({ secrets, secretsEnabled, secretRuleIds }) => {
        const results = await collect(secrets);

        // While enabled, the variable checks leave secrets to the secret rules.
        expect(runWorkflowYamlValidations).toHaveBeenCalledWith(
          expect.objectContaining({ secretsEnabled })
        );
        expect(
          results.filter(({ owner }) => owner === 'secret-validation').map(({ ruleId }) => ruleId)
        ).toEqual(secretRuleIds);
      }
    );
  });
});
