/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument } from 'yaml';
import type { WorkflowValidationRuleId, WorkflowYaml } from '@kbn/workflows';
import type { PublicTriggerDefinition } from '@kbn/workflows-extensions/public';
import type { YamlValidationResult } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';
import { getYamlMarkerRuleId } from './get_yaml_marker_rule_id';
import { validateGraphBuild } from './validate_graph_build';
import { validateIgnoredFetcherSetting } from './validate_ignored_fetcher_setting';
import { validateIgnoredTimezoneSetting } from './validate_ignored_timezone_setting';
import { validateLiquidTemplate } from './validate_liquid_template';
import { validateSchemaRefinements } from './validate_schema_refinements';
import { validateStepNameUniqueness } from './validate_step_name_uniqueness';
import { validateTriggerConditions } from './validate_trigger_conditions';
import type { ServiceAccountLookup } from '../../../../common/lib/validate_service_account_reference';
import { validateServiceAccountReference } from '../../../../common/lib/validate_service_account_reference';
import { validateWorkflowYaml } from '../../../../common/lib/validate_workflow_yaml';
import { getWorkflowZodSchema } from '../../../../common/schema';
import { performComputation } from '../../../entities/workflows/store/workflow_detail/utils/computation';
import { triggerSchemas } from '../../../trigger_schemas';

const INVALID_YAML = 'name: [unclosed';
const SCHEMA_VIOLATION_YAML = ['enabled: true', 'steps: []'].join('\n');
const SCHEMA_REFINEMENT_YAML = [
  'name: parallel-mode',
  'triggers:',
  '  - type: manual',
  'steps:',
  '  - name: fan_out',
  '    type: parallel',
  '    foreach: "{{ [1, 2] }}"',
].join('\n');
const INVALID_LIQUID_YAML = [
  'name: invalid-liquid',
  'enabled: true',
  'triggers:',
  '  - type: manual',
  'steps:',
  '  - name: console_step',
  '    type: console',
  '    with:',
  '      message: "{{ unclosed"',
].join('\n');
const DUPLICATE_STEP_YAML = [
  'name: duplicate-steps',
  'enabled: true',
  'triggers:',
  '  - type: manual',
  'steps:',
  '  - name: duplicate_step',
  '    type: console',
  '    with:',
  '      message: first',
  '  - name: duplicate_step',
  '    type: console',
  '    with:',
  '      message: second',
].join('\n');
const GRAPH_BUILD_ERROR_YAML = [
  "version: '1'",
  'name: nested-flow-control',
  'enabled: true',
  'triggers:',
  '  - type: manual',
  'steps:',
  '  - name: outer',
  '    type: parallel',
  '    foreach: "{{ [1,2] }}"',
  '    steps:',
  '      - name: inner',
  '        type: parallel',
  '        foreach: "{{ [3,4] }}"',
  '        steps:',
  '          - name: leaf',
  '            type: console',
  '            with:',
  '              message: leaf',
].join('\n');
const CUSTOM_TRIGGER_ID = 'example.custom_trigger';
const INVALID_TRIGGER_YAML = [
  "version: '1'",
  'name: invalid-trigger-condition',
  'enabled: true',
  'triggers:',
  `  - type: ${CUSTOM_TRIGGER_ID}`,
  '    on:',
  '      condition: "event.unknown_field: value"',
  'steps:',
  '  - name: console_step',
  '    type: console',
  '    with:',
  '      message: test',
].join('\n');
const KIBANA_FETCHER_YAML = [
  "version: '1'",
  'name: kibana-fetcher',
  'enabled: true',
  'triggers:',
  '  - type: manual',
  'steps:',
  '  - name: status',
  '    type: kibana.request',
  '    with:',
  '      method: GET',
  '      path: /api/status',
  '      fetcher:',
  '        skip_ssl_verification: true',
].join('\n');
const SETTINGS_TIMEZONE_YAML = [
  "version: '1'",
  'name: settings-timezone',
  'enabled: true',
  'settings:',
  '  timezone: Europe/Rome',
  'triggers:',
  '  - type: manual',
  '    quota: { max: 2, window: 1d }',
  'steps:',
  '  - name: hello',
  '    type: console',
  '    with:',
  '      message: hi',
].join('\n');
const runAsWorkflowYaml = (runAs: string) =>
  [
    "version: '1'",
    'name: run-as-parity',
    'enabled: true',
    'settings:',
    `  run_as: ${runAs}`,
    'triggers:',
    '  - type: manual',
    'steps:',
    '  - name: hello',
    '    type: console',
    '    with:',
    '      message: hi',
  ].join('\n');

const getServiceAccountClientRuleIds = async (
  yaml: string,
  lookup: ServiceAccountLookup
): Promise<WorkflowValidationRuleId[]> => {
  const lineCounter = new LineCounter();
  const yamlDocument = parseDocument(yaml, { lineCounter });
  return getClientRuleIds(await validateServiceAccountReference(yamlDocument, lineCounter, lookup));
};

const workflowSchema = getWorkflowZodSchema({}, []);
const workflowSchemaWithCustomTrigger = getWorkflowZodSchema({}, [CUSTOM_TRIGGER_ID]);
const customTriggerDefinition: PublicTriggerDefinition = {
  id: CUSTOM_TRIGGER_ID,
  stability: 'tech_preview',
  title: 'Example custom trigger',
  description: 'Example custom trigger for validation parity tests',
  eventSchema: z.object({ severity: z.string() }),
};

const getClientRuleIds = (results: YamlValidationResult[]): WorkflowValidationRuleId[] =>
  results.flatMap(({ ruleId }) => (ruleId ? [ruleId] : []));

const getServerRuleIds = async (
  yaml: string,
  options?: Parameters<typeof validateWorkflowYaml>[2]
): Promise<WorkflowValidationRuleId[]> => {
  const { diagnostics } = await validateWorkflowYaml(
    yaml,
    options?.triggerDefinitions ? workflowSchemaWithCustomTrigger : workflowSchema,
    options
  );
  return diagnostics.map(({ ruleId }) => ruleId);
};

interface RuleParityCase {
  name: string;
  expectedRuleId: WorkflowValidationRuleId;
  getClientRuleIds: () => WorkflowValidationRuleId[] | Promise<WorkflowValidationRuleId[]>;
  getServerRuleIds: () => Promise<WorkflowValidationRuleId[]>;
}

const ruleParityCases: RuleParityCase[] = [
  {
    name: 'YAML syntax errors',
    expectedRuleId: 'yamlSyntaxError',
    getClientRuleIds: () => [getYamlMarkerRuleId('YAML')],
    getServerRuleIds: () => getServerRuleIds(INVALID_YAML),
  },
  {
    name: 'schema violations',
    expectedRuleId: 'schemaViolation',
    getClientRuleIds: () => [getYamlMarkerRuleId('yaml-schema:workflow')],
    getServerRuleIds: () => getServerRuleIds(SCHEMA_VIOLATION_YAML),
  },
  {
    name: 'schema refinements',
    expectedRuleId: 'schemaViolation',
    getClientRuleIds: () => {
      const lineCounter = new LineCounter();
      parseDocument(SCHEMA_REFINEMENT_YAML, { lineCounter });
      return getClientRuleIds(
        validateSchemaRefinements(SCHEMA_REFINEMENT_YAML, lineCounter, workflowSchema)
      );
    },
    getServerRuleIds: () => getServerRuleIds(SCHEMA_REFINEMENT_YAML),
  },
  {
    name: 'Liquid syntax errors',
    expectedRuleId: 'liquidSyntaxError',
    getClientRuleIds: () => {
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(INVALID_LIQUID_YAML, { lineCounter });
      return getClientRuleIds(
        validateLiquidTemplate(INVALID_LIQUID_YAML, yamlDocument, lineCounter)
      );
    },
    getServerRuleIds: () => getServerRuleIds(INVALID_LIQUID_YAML),
  },
  {
    name: 'duplicate step names',
    expectedRuleId: 'duplicateStepName',
    getClientRuleIds: () => {
      const { yamlDocument, yamlLineCounter } = performComputation(DUPLICATE_STEP_YAML);
      if (!yamlDocument || !yamlLineCounter) {
        throw new Error('Expected duplicate-step fixture to parse');
      }
      return getClientRuleIds(validateStepNameUniqueness(yamlDocument, yamlLineCounter));
    },
    getServerRuleIds: () => getServerRuleIds(DUPLICATE_STEP_YAML),
  },
  {
    name: 'graph build errors',
    expectedRuleId: 'graphBuildError',
    getClientRuleIds: () => {
      const { graphBuildError, workflowLookup, yamlLineCounter } =
        performComputation(GRAPH_BUILD_ERROR_YAML);
      return getClientRuleIds(validateGraphBuild(graphBuildError, workflowLookup, yamlLineCounter));
    },
    getServerRuleIds: () => getServerRuleIds(GRAPH_BUILD_ERROR_YAML),
  },
  {
    name: 'invalid trigger conditions',
    expectedRuleId: 'invalidTriggerCondition',
    getClientRuleIds: () => {
      const getTriggerDefinitionSpy = jest
        .spyOn(triggerSchemas, 'getTriggerDefinition')
        .mockReturnValue(customTriggerDefinition);
      try {
        return getClientRuleIds(
          validateTriggerConditions(
            parseDocument(INVALID_TRIGGER_YAML).toJS() as unknown as WorkflowYaml,
            parseDocument(INVALID_TRIGGER_YAML)
          )
        );
      } finally {
        getTriggerDefinitionSpy.mockRestore();
      }
    },
    getServerRuleIds: () =>
      getServerRuleIds(INVALID_TRIGGER_YAML, { triggerDefinitions: [customTriggerDefinition] }),
  },
  {
    name: 'ignored kibana fetcher setting',
    expectedRuleId: 'ignoredFetcherSetting',
    getClientRuleIds: () => {
      const { workflowLookup, yamlLineCounter } = performComputation(KIBANA_FETCHER_YAML);
      if (!workflowLookup || !yamlLineCounter) {
        throw new Error('Expected kibana fetcher fixture to parse');
      }
      return getClientRuleIds(validateIgnoredFetcherSetting(workflowLookup, yamlLineCounter));
    },
    getServerRuleIds: () => getServerRuleIds(KIBANA_FETCHER_YAML),
  },
  {
    name: 'settings.timezone even when a trigger has a quota',
    expectedRuleId: 'ignoredTimezoneSetting',
    getClientRuleIds: () => {
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(SETTINGS_TIMEZONE_YAML, { lineCounter });
      return getClientRuleIds(validateIgnoredTimezoneSetting(yamlDocument, lineCounter));
    },
    getServerRuleIds: () => getServerRuleIds(SETTINGS_TIMEZONE_YAML),
  },
  {
    name: 'unavailable settings.run_as mode',
    expectedRuleId: 'runAsModeUnavailable',
    getClientRuleIds: () =>
      getServiceAccountClientRuleIds(runAsWorkflowYaml('owner'), async () => ({
        status: 'unknown',
      })),
    getServerRuleIds: () =>
      getServerRuleIds(runAsWorkflowYaml('owner'), { checkRunAsModeAvailability: true }),
  },
  {
    name: 'missing settings.run_as service account',
    expectedRuleId: 'serviceAccountNotFound',
    getClientRuleIds: () =>
      getServiceAccountClientRuleIds(runAsWorkflowYaml('missing-sa'), async () => ({
        status: 'not_found',
      })),
    getServerRuleIds: () =>
      getServerRuleIds(runAsWorkflowYaml('missing-sa'), {
        checkRunAsModeAvailability: true,
        lookupServiceAccount: async () => ({ status: 'not_found' }),
      }),
  },
  {
    name: 'unavailable settings.run_as service account',
    expectedRuleId: 'serviceAccountUnavailable',
    getClientRuleIds: () =>
      getServiceAccountClientRuleIds(runAsWorkflowYaml('disabled-sa'), async () => ({
        status: 'found',
        account: { name: 'Disabled SA', enabled: false, assumable: true },
      })),
    getServerRuleIds: () =>
      getServerRuleIds(runAsWorkflowYaml('disabled-sa'), {
        checkRunAsModeAvailability: true,
        lookupServiceAccount: async () => ({
          status: 'found',
          account: { name: 'Disabled SA', enabled: false, assumable: true },
        }),
      }),
  },
  {
    name: 'failed settings.run_as service account lookup',
    expectedRuleId: 'serviceAccountLookupFailed',
    getClientRuleIds: () =>
      getServiceAccountClientRuleIds(runAsWorkflowYaml('kibana/nonexistent'), async () => ({
        status: 'error',
      })),
    getServerRuleIds: () =>
      getServerRuleIds(runAsWorkflowYaml('kibana/nonexistent'), {
        checkRunAsModeAvailability: true,
        lookupServiceAccount: async () => ({ status: 'error' }),
      }),
  },
];

describe('workflow validation rule parity', () => {
  it.each(ruleParityCases)(
    'uses $expectedRuleId for $name in both client and server validation',
    async ({ expectedRuleId, getClientRuleIds: getClientIds, getServerRuleIds: getServerIds }) => {
      const clientRuleId = (await getClientIds()).find((ruleId) => ruleId === expectedRuleId);
      const serverRuleId = (await getServerIds()).find((ruleId) => ruleId === expectedRuleId);

      expect(clientRuleId).toBe(expectedRuleId);
      expect(serverRuleId).toBe(clientRuleId);
    }
  );
});
