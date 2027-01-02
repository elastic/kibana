/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock, savedObjectsServiceMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { CustomTriggerSchemaConfig } from '@kbn/workflows';
import { z } from '@kbn/zod/v4';
import type { WorkflowValidationDeps } from './types';
import {
  MAX_CONCURRENT_ESQL_COLUMNS_REQUESTS,
  MAX_ESQL_COLUMNS_REQUESTS,
  MAX_VALIDATED_ESQL_STEPS,
  WorkflowValidationService,
} from './workflow_validation_service';

const mockGetSources = jest.fn();
const mockGetColumnsFor = jest.fn();
jest.mock('@kbn/esql-server-utils', () => ({
  buildServerESQLCallbacks: () => ({
    getSources: mockGetSources,
    getColumnsFor: mockGetColumnsFor,
  }),
}));

const hostNameColumns = [{ name: 'host.name', type: 'keyword', userDefined: false }];

interface MakeDepsOptions {
  /** Value of `workflowsManagement.forms.enabled`. */
  formsEnabled?: boolean;
  /** Connector types the request can see, as `listTypes` returns them. */
  listedConnectorTypes?: Array<Record<string, unknown>>;
  /** Registered step definitions, keyed by step type. */
  stepDefinitions?: Record<string, { outputSchema?: z.ZodType }>;
  /** Workflows the request can see, as `getWorkflowsForOutputs` returns them. */
  workflows?: Array<{ id: string; name: string; definition: unknown }>;
}

const makeDeps = (
  listedTriggers: CustomTriggerSchemaConfig[] = [],
  {
    listedConnectorTypes = [],
    stepDefinitions = {},
    workflows = [],
    formsEnabled = false,
  }: MakeDepsOptions = {}
): {
  deps: WorkflowValidationDeps;
  actionsClient: { getAll: jest.Mock };
  actionsClientWithRequest: { listTypes: jest.Mock };
} => {
  const actionsClient = { getAll: jest.fn().mockResolvedValue([]) };
  const actionsClientWithRequest = {
    listTypes: jest.fn().mockResolvedValue(listedConnectorTypes),
  };
  return {
    deps: {
      workflowsExtensions: {
        getAllTriggerDefinitions: () => listedTriggers as any,
        isReady: jest.fn().mockResolvedValue(undefined),
        getTriggerDefinition: (triggerType: string) =>
          listedTriggers.find(({ id }) => id === triggerType) as any,
        getStepDefinition: (stepTypeId: string) => stepDefinitions[stepTypeId] as any,
      } as any,
      getActionsClient: jest.fn().mockResolvedValue(actionsClient) as any,
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest) as any,
      getCoreStart: () =>
        ({
          elasticsearch: {
            client: { asScoped: jest.fn().mockReturnValue({ asCurrentUser: {} }) },
          },
          savedObjects: savedObjectsServiceMock.createStartContract(),
          security: { authz: { ols: null } },
        }) as any,
      licensing: licensingMock.createStart(),
      logger: loggingSystemMock.createLogger(),
      getWorkflowsForOutputs: jest.fn(async (ids: string[]) =>
        workflows.filter(({ id }) => ids.includes(id))
      ),
      formsEnabled,
      secretsEnabled: false,
    },
    actionsClient,
    actionsClientWithRequest,
  };
};

const slackConnectorType = {
  id: '.slack',
  name: 'Slack',
  enabled: true,
  enabledInConfig: true,
  enabledInLicense: true,
  minimumLicenseRequired: 'gold',
  supportedFeatureIds: ['workflows'],
};

const slackWorkflowYaml = (reference: string) =>
  [
    'name: connector-output',
    'enabled: true',
    'triggers:',
    '  - type: manual',
    'steps:',
    '  - name: notify',
    '    type: slack',
    '    connector-id: my-slack',
    '    with:',
    '      message: "hello"',
    '  - name: log',
    '    type: console',
    '    with:',
    `      message: "${reference}"`,
    '',
  ].join('\n');

describe('WorkflowValidationService', () => {
  describe('getRegisteredCustomTriggerDefinitions', () => {
    it('returns triggers from workflows extensions', () => {
      const { deps } = makeDeps([{ id: 'cases.caseUpdated' }]);
      const service = new WorkflowValidationService(deps);

      expect(service.getRegisteredCustomTriggerDefinitions()).toEqual([
        { id: 'cases.caseUpdated' },
      ]);
    });

    it('returns an empty array when no triggers are registered', () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);

      expect(service.getRegisteredCustomTriggerDefinitions()).toEqual([]);
    });
  });

  describe('getAvailableConnectors', () => {
    it('delegates to the library helper with the plumbed clients and spaceId', async () => {
      const { deps, actionsClient, actionsClientWithRequest } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const result = await service.getAvailableConnectors('my-space', request);

      expect(actionsClient.getAll).toHaveBeenCalledWith('my-space');
      expect(actionsClientWithRequest.listTypes).toHaveBeenCalled();
      expect(result).toEqual({ connectorTypes: {}, totalConnectors: 0 });
    });
  });

  describe('getWorkflowZodSchema', () => {
    it('fetches available connectors once and produces a schema', async () => {
      const { deps, actionsClient } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const schema = await service.getWorkflowZodSchema({ loose: false }, 'default', request);

      expect(schema).toBeDefined();
      expect(typeof (schema as any).parse).toBe('function');
      expect(actionsClient.getAll).toHaveBeenCalledTimes(1);
    });
  });

  describe('validateWorkflow', () => {
    it('returns an invalid result with parse errors for malformed YAML', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const result = await service.validateWorkflow(':::\nnot yaml', 'default', request, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: false,
      });

      expect(result.valid).toBe(false);
      expect(result.diagnostics.length).toBeGreaterThan(0);
    });

    it('returns a valid result for a well-formed workflow YAML', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const yaml = [
        'name: ok',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "hello"',
        '',
      ].join('\n');

      const result = await service.validateWorkflow(yaml, 'default', request, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: false,
      });

      expect(result.valid).toBe(true);
    });

    it('reports variable diagnostics for an unresolvable reference', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const yaml = [
        'name: bad-reference',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'consts:',
        '  greeting: hello',
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "{{ consts.missing }}"',
        '',
      ].join('\n');

      const result = await service.validateWorkflow(yaml, 'default', request, {
        isManaged: false,
        includeVariableRules: true,
        includeEsqlRules: true,
      });

      expect(result.diagnostics.some(({ source }) => source === 'variable')).toBe(true);
    });

    it('reports no variable diagnostics for a reference that resolves', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const yaml = [
        'name: good-reference',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'consts:',
        '  greeting: hello',
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "{{ consts.greeting }}"',
        '',
      ].join('\n');

      const result = await service.validateWorkflow(yaml, 'default', request, {
        isManaged: false,
        includeVariableRules: true,
        includeEsqlRules: true,
      });

      expect(result.diagnostics.filter(({ source }) => source === 'variable')).toEqual([]);
    });

    it('checks references to the outputs of a called workflow', async () => {
      const { deps } = makeDeps([], {
        workflows: [
          {
            id: 'alert-context',
            name: 'Alert context',
            definition: {
              outputs: [
                { name: 'severity', type: 'string' },
                { name: 'summary', type: 'string' },
              ],
              steps: [
                {
                  name: 'done',
                  type: 'workflow.output',
                  with: { severity: 'high', summary: 'ok', legacy_score: 1 },
                },
              ],
            },
          },
        ],
      });
      const service = new WorkflowValidationService(deps);
      const callerYaml = (reference: string) =>
        [
          'name: caller',
          'enabled: true',
          'triggers:',
          '  - type: manual',
          'steps:',
          '  - name: ctx',
          '    type: workflow.execute',
          '    with:',
          '      workflow-id: alert-context',
          '  - name: log',
          '    type: console',
          '    with:',
          `      message: "${reference}"`,
          '',
        ].join('\n');
      const variableDiagnostics = async (reference: string) =>
        (
          await service.validateWorkflow(callerYaml(reference), 'default', {} as any, {
            isManaged: false,
            includeVariableRules: true,
            includeEsqlRules: false,
          })
        ).diagnostics.filter(({ source }) => source === 'variable');

      expect(await variableDiagnostics('{{ steps.ctx.output.sumary }}')).toEqual([
        expect.objectContaining({
          severity: 'error',
          ruleId: 'invalidVariableReference',
          message:
            'Workflow "Alert context" doesn’t return an output named "sumary". It returns: severity, summary, legacy_score',
        }),
      ]);
      expect(await variableDiagnostics('{{ steps.ctx.output.legacy_score }}')).toEqual([]);
      expect(deps.getWorkflowsForOutputs).toHaveBeenCalledWith(
        ['alert-context'],
        'default',
        expect.anything()
      );
    });

    it('checks the other variables when the called workflows fail to load', async () => {
      const { deps } = makeDeps();
      deps.getWorkflowsForOutputs = jest.fn().mockRejectedValue(new Error('search failed'));
      const service = new WorkflowValidationService(deps);
      const yaml = [
        'name: caller',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: ctx',
        '    type: workflow.execute',
        '    with:',
        '      workflow-id: alert-context',
        '  - name: log',
        '    type: console',
        '    with:',
        '      message: "{{ steps.ctx.output.sumary }} {{ steps.missing.output }}"',
        '',
      ].join('\n');

      const result = await service.validateWorkflow(yaml, 'default', {} as any, {
        isManaged: false,
        includeVariableRules: true,
        includeEsqlRules: false,
      });

      expect(
        result.diagnostics.filter(
          ({ source, severity }) => source === 'variable' && severity === 'error'
        )
      ).toEqual([expect.objectContaining({ message: 'Variable steps.missing.output is invalid' })]);
      expect(result.notChecked).toEqual([
        'References to the outputs of called workflows: the called workflows could not be loaded.',
      ]);
    });

    it('resolves a reference against a registered step output', async () => {
      // The registered definition must win over the connector contract for the
      // same step type: `known` exists only on the definition, `channel` only on
      // the connector.
      const { deps } = makeDeps([], {
        listedConnectorTypes: [slackConnectorType],
        stepDefinitions: { slack: { outputSchema: z.object({ known: z.string() }) } },
      });
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const resolves = await service.validateWorkflow(
        slackWorkflowYaml('{{ steps.notify.output.known }}'),
        'default',
        request,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );
      const fromConnectorOnly = await service.validateWorkflow(
        slackWorkflowYaml('{{ steps.notify.output.channel }}'),
        'default',
        request,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );

      expect(resolves.diagnostics.filter(({ source }) => source === 'variable')).toEqual([]);
      expect(
        fromConnectorOnly.diagnostics.filter(({ source }) => source === 'variable')
      ).not.toEqual([]);
    });

    it('resolves a reference against a connector the request can see', async () => {
      // `slack` exists only because `listTypes` reports it, so this covers the
      // request-scoped connector contracts rather than the static set.
      const { deps } = makeDeps([], { listedConnectorTypes: [slackConnectorType] });
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const resolves = await service.validateWorkflow(
        slackWorkflowYaml('{{ steps.notify.output.channel }}'),
        'default',
        request,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );
      const missing = await service.validateWorkflow(
        slackWorkflowYaml('{{ steps.notify.output.missing }}'),
        'default',
        request,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );

      expect(resolves.diagnostics.filter(({ source }) => source === 'variable')).toEqual([]);
      expect(missing.diagnostics.filter(({ source }) => source === 'variable')).not.toEqual([]);
    });

    it('does not apply variable rules, so a run is not blocked by them', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      // `invalidVariableReference` is an error, and inline execution, workflow
      // test and step test all throw when the result is invalid.
      const yaml = [
        'name: bad-reference',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'consts:',
        '  greeting: hello',
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "{{ consts.missing }}"',
        '',
      ].join('\n');

      const gate = await service.validateWorkflow(yaml, 'default', request, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: false,
      });
      const diagnostics = await service.validateWorkflow(yaml, 'default', request, {
        isManaged: false,
        includeVariableRules: true,
        includeEsqlRules: true,
      });

      expect(gate.diagnostics.filter(({ source }) => source === 'variable')).toEqual([]);
      expect(gate.valid).toBe(true);
      expect(diagnostics.diagnostics.some(({ source }) => source === 'variable')).toBe(true);
    });

    it('fails save when a requiresConnectorId trigger is missing connector-id', async () => {
      const connectorEventTriggerId = 'example.connector_event';
      const { deps } = makeDeps([{ id: connectorEventTriggerId, requiresConnectorId: true }]);
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const yaml = [
        'name: connector-event',
        'enabled: true',
        'triggers:',
        `  - type: ${connectorEventTriggerId}`,
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "hello"',
        '',
      ].join('\n');

      const result = await service.validateWorkflow(yaml, 'default', request, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: false,
      });

      expect(result.valid).toBe(false);
      expect(result.diagnostics.some((d) => d.source === 'schema')).toBe(true);
      expect(result.diagnostics.some((d) => d.message.includes('connector-id'))).toBe(true);
    });

    it('accepts a requiresConnectorId trigger when connector-id is present', async () => {
      const connectorEventTriggerId = 'example.connector_event';
      const { deps } = makeDeps([{ id: connectorEventTriggerId, requiresConnectorId: true }]);
      const service = new WorkflowValidationService(deps);
      const request = {} as any;

      const yaml = [
        'name: connector-event',
        'enabled: true',
        'triggers:',
        `  - type: ${connectorEventTriggerId}`,
        '    connector-id: webhook-1',
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "hello"',
        '',
      ].join('\n');

      const result = await service.validateWorkflow(yaml, 'default', request, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: false,
      });

      expect(result.valid).toBe(true);
    });
  });

  describe('form trigger feature flag', () => {
    const formWorkflowYaml = [
      'name: form',
      'triggers:',
      '  - type: form',
      '    title: Report an incident',
      'steps:',
      '  - name: step-one',
      '    type: console',
      '    with:',
      '      message: "hello"',
      '',
    ].join('\n');

    it.each([
      [false, false],
      [true, true],
    ])(
      'with workflowsManagement.forms.enabled %s, a form trigger is valid: %s',
      async (formsEnabled, valid) => {
        const { deps } = makeDeps([], { formsEnabled });
        const service = new WorkflowValidationService(deps);
        const request = {} as any;

        const result = await service.validateWorkflow(formWorkflowYaml, 'default', request, {
          isManaged: false,
          includeVariableRules: false,
          includeEsqlRules: false,
        });
        const schema = await service.getWorkflowZodSchema({ loose: false }, 'default', request);

        expect(result.valid).toBe(valid);
        expect(
          schema.safeParse({
            name: 'form',
            triggers: [{ type: 'form', title: 'Report an incident' }],
            steps: [{ name: 'step-one', type: 'console', with: { message: 'hello' } }],
          }).success
        ).toBe(valid);
      }
    );
  });

  describe('validateWorkflow ES|QL rules', () => {
    const esqlWorkflowYaml = (query: string) =>
      [
        'name: esql',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: search',
        '    type: elasticsearch.esql.query',
        '    with:',
        `      query: "${query}"`,
        '',
      ].join('\n');

    beforeEach(() => {
      mockGetSources.mockReset();
      mockGetSources.mockResolvedValue([{ name: 'logs-app', hidden: false }]);
      mockGetColumnsFor.mockReset();
      mockGetColumnsFor.mockResolvedValue(hostNameColumns);
    });

    const esqlSteps = (queries: string[]) =>
      [
        'name: esql',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'steps:',
        ...queries.flatMap((query, index) => [
          `  - name: search_${index}`,
          '    type: elasticsearch.esql.query',
          '    with:',
          `      query: "${query}"`,
        ]),
        '',
      ].join('\n');

    it('reports an unknown field as an esql error and marks the result invalid', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);

      const result = await service.validateWorkflow(
        esqlWorkflowYaml('FROM logs-app | KEEP hostname'),
        'default',
        {} as any,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );

      expect(result.valid).toBe(false);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          severity: 'error',
          source: 'esql',
          ruleId: 'esqlDiagnostic',
          path: ['steps', 0, 'with', 'query'],
          message: expect.stringContaining('hostname'),
        }),
      ]);
    });

    it('accepts a query against a known index and field', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);

      const result = await service.validateWorkflow(
        esqlWorkflowYaml('FROM logs-app | KEEP host.name'),
        'default',
        {} as any,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );

      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
    });

    it('reports a command the cluster license does not allow', async () => {
      const { deps } = makeDeps();
      deps.licensing.getLicense = jest
        .fn()
        .mockResolvedValue(licensingMock.createLicense({ license: { type: 'basic' } }));
      const service = new WorkflowValidationService(deps);

      const result = await service.validateWorkflow(
        esqlWorkflowYaml('FROM logs-app | CHANGE_POINT host.name'),
        'default',
        {} as any,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );

      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          source: 'esql',
          message: expect.stringContaining('CHANGE_POINT requires a PLATINUM license'),
        })
      );
    });

    it('does not run ES|QL rules for callers that gate on the result', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);

      const result = await service.validateWorkflow(
        esqlWorkflowYaml('FROM no-such-index | WHERE'),
        'default',
        {} as any,
        { includeVariableRules: false, includeEsqlRules: false, isManaged: false }
      );

      expect(result.valid).toBe(true);
      expect(mockGetSources).not.toHaveBeenCalled();
    });

    it('fetches sources once for several ES|QL steps', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService(deps);
      const yaml = [
        esqlWorkflowYaml('FROM logs-app | LIMIT 1'),
        '  - name: search_two',
        '    type: elasticsearch.esql.query',
        '    with:',
        '      query: "FROM logs-app | LIMIT 2"',
        '',
      ].join('\n');

      await service.validateWorkflow(yaml, 'default', {} as any, {
        isManaged: false,
        includeVariableRules: true,
        includeEsqlRules: true,
      });

      expect(mockGetSources).toHaveBeenCalledTimes(1);
    });

    it('requests columns once for many steps that read the same index', async () => {
      const service = new WorkflowValidationService(makeDeps().deps);
      const queries = Array.from({ length: 50 }, (_, i) => `FROM logs-app | LIMIT ${i + 1}`);

      await service.validateWorkflow(esqlSteps(queries), 'default', {} as any, {
        isManaged: false,
        includeVariableRules: true,
        includeEsqlRules: true,
      });

      expect(mockGetColumnsFor).toHaveBeenCalledTimes(1);
    });

    it('requests columns again for the next validation', async () => {
      const service = new WorkflowValidationService(makeDeps().deps);
      const yaml = esqlWorkflowYaml('FROM logs-app | LIMIT 1');
      const options = { includeVariableRules: true, includeEsqlRules: true, isManaged: false };

      await service.validateWorkflow(yaml, 'default', {} as any, options);
      await service.validateWorkflow(yaml, 'default', {} as any, options);

      expect(mockGetColumnsFor).toHaveBeenCalledTimes(2);
    });

    it(`sends at most ${MAX_CONCURRENT_ESQL_COLUMNS_REQUESTS} column requests at a time`, async () => {
      const indices = Array.from({ length: 20 }, (_, i) => `logs-${i}`);
      mockGetSources.mockResolvedValue(indices.map((name) => ({ name, hidden: false })));
      let inFlight = 0;
      let maxInFlight = 0;
      mockGetColumnsFor.mockImplementation(async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        return hostNameColumns;
      });
      const service = new WorkflowValidationService(makeDeps().deps);

      await service.validateWorkflow(
        esqlSteps(indices.map((index) => `FROM ${index} | LIMIT 1`)),
        'default',
        {} as any,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );

      expect(mockGetColumnsFor).toHaveBeenCalledTimes(indices.length);
      expect(maxInFlight).toBe(MAX_CONCURRENT_ESQL_COLUMNS_REQUESTS);
    });

    it(`validates only the first ${MAX_VALIDATED_ESQL_STEPS} ES|QL steps`, async () => {
      const service = new WorkflowValidationService(makeDeps().deps);
      const queries = Array.from(
        { length: MAX_VALIDATED_ESQL_STEPS + 1 },
        (_, i) =>
          `FROM logs-app | KEEP ${i === MAX_VALIDATED_ESQL_STEPS ? 'hostname' : 'host.name'}`
      );

      const result = await service.validateWorkflow(esqlSteps(queries), 'default', {} as any, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: true,
      });

      expect(result.diagnostics.filter(({ source }) => source === 'esql')).toEqual([]);
      expect(result.notChecked).toContain(
        `ES|QL queries of 1 steps: only the first ${MAX_VALIDATED_ESQL_STEPS} ES|QL steps are validated.`
      );
    });

    it(`fetches columns for at most ${MAX_ESQL_COLUMNS_REQUESTS} sources`, async () => {
      const joinsPerStep = 3;
      const lookups = Array.from(
        { length: MAX_VALIDATED_ESQL_STEPS * joinsPerStep },
        (_, i) => `lookup-${i}`
      );
      mockGetSources.mockResolvedValue(
        ['logs-joins', ...lookups].map((name) => ({ name, hidden: false }))
      );
      const queries = Array.from({ length: MAX_VALIDATED_ESQL_STEPS }, (_, step) =>
        [
          'FROM logs-joins',
          ...Array.from(
            { length: joinsPerStep },
            (__, join) => `LOOKUP JOIN ${lookups[step * joinsPerStep + join]} ON host.name`
          ),
          'KEEP host.name',
        ].join(' | ')
      );
      const service = new WorkflowValidationService(makeDeps().deps);

      const result = await service.validateWorkflow(esqlSteps(queries), 'default', {} as any, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: true,
      });

      const sourceCount = 1 + lookups.length;
      expect(mockGetColumnsFor).toHaveBeenCalledTimes(MAX_ESQL_COLUMNS_REQUESTS);
      expect(result.notChecked).toContain(
        `ES|QL: fields of ${
          sourceCount - MAX_ESQL_COLUMNS_REQUESTS
        } sources were not checked: one validation fetches columns for at most ${MAX_ESQL_COLUMNS_REQUESTS} sources.`
      );
    });
  });

  describe('settings.run_as mode guard', () => {
    it.each(['owner', 'initiator'] as const)(
      'marks settings.run_as: %s invalid with runAsModeUnavailable',
      async (mode) => {
        const service = new WorkflowValidationService(makeDeps().deps);
        const yaml = [
          "version: '1'",
          'name: Run as test',
          'settings:',
          `  run_as: ${mode}`,
          'triggers:',
          '  - type: manual',
          'steps:',
          '  - name: hello',
          '    type: console',
          '    with:',
          '      message: hi',
        ].join('\n');

        const result = await service.validateWorkflow(yaml, 'default', {} as any, {
          isManaged: false,
          includeVariableRules: false,
          includeEsqlRules: false,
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

    it('accepts owner but still marks initiator invalid with runAsModeUnavailable when runAsModesEnabled is true', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowValidationService({ ...deps, runAsModesEnabled: true });
      const makeYaml = (mode: string) =>
        [
          "version: '1'",
          'name: Run as test',
          'settings:',
          `  run_as: ${mode}`,
          'triggers:',
          '  - type: manual',
          'steps:',
          '  - name: hello',
          '    type: console',
          '    with:',
          '      message: hi',
        ].join('\n');

      const ownerResult = await service.validateWorkflow(makeYaml('owner'), 'default', {} as any, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: false,
      });
      expect(ownerResult.valid).toBe(true);
      expect(ownerResult.diagnostics).not.toContainEqual(
        expect.objectContaining({ ruleId: 'runAsModeUnavailable' })
      );

      const initiatorResult = await service.validateWorkflow(
        makeYaml('initiator'),
        'default',
        {} as any,
        {
          isManaged: false,
          includeVariableRules: false,
          includeEsqlRules: false,
        }
      );
      expect(initiatorResult.valid).toBe(false);
      expect(initiatorResult.diagnostics).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          ruleId: 'runAsModeUnavailable',
          path: ['settings', 'run_as'],
        })
      );

      const aliasedInitiatorYaml = [
        "version: '1'",
        'name: &mode initiator',
        'settings:',
        '  run_as: *mode',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: hello',
        '    type: console',
        '    with:',
        '      message: hi',
      ].join('\n');
      const aliasedResult = await service.validateWorkflow(
        aliasedInitiatorYaml,
        'default',
        {} as any,
        {
          isManaged: false,
          includeVariableRules: false,
          includeEsqlRules: false,
        }
      );
      expect(aliasedResult.valid).toBe(false);
      expect(aliasedResult.diagnostics).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          ruleId: 'runAsModeUnavailable',
          path: ['settings', 'run_as'],
        })
      );
    });
  });
});
