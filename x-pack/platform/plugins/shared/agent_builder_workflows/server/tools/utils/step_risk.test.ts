/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaRegistry } from '@elastic/schemas/kibana/tools/index.js';
import { createNonInteractiveConfig } from '@kbn/agent-builder-common';
import { createConnectorSpecProvider, type ConnectorSpecInfo } from '@kbn/agent-builder-server';
import { getKibanaConnectors } from '@kbn/workflows';
import { findUnsafeSteps, getStepRisk, getWorkflowSteps, KIBANA_STEP_APIS } from './step_risk';

const buildSummary = (
  id: string,
  actions: Array<{ name: string; scope: 'read' | 'write' | 'destroy' }>
): ConnectorSpecInfo => ({
  id,
  displayName: id,
  description: `${id} connector`,
  isTechnicalPreview: false,
  authTypeIds: [],
  isEarsExperimental: false,
  actions: actions.map(({ name, scope }) => ({ name, scope, isTool: true })),
});

/** Connector specs as the actions plugin serves them, including a type outside the in-tree package. */
const specProvider = createConnectorSpecProvider({
  actionsStart: {
    listTypes: () => [
      {
        id: '.slack2',
        specSummary: buildSummary('.slack2', [
          { name: 'listChannels', scope: 'read' },
          { name: 'postMessage', scope: 'write' },
        ]),
      },
      {
        id: '.catalog-only',
        specSummary: buildSummary('.catalog-only', [
          { name: 'listThings', scope: 'read' },
          { name: 'deleteThing', scope: 'destroy' },
        ]),
      },
    ],
  },
});

const normalizePath = (path: string): string => path.replace(/\{[^}]+\}/g, '{}');

describe('getStepRisk', () => {
  it.each([
    ['console', { safe: true, destructive: false }],
    ['waitForInput', { safe: true, destructive: false }],
    ['workflow.execute', { safe: false, destructive: false }],
    ['cases.getCase', { safe: true, destructive: false }],
    ['cases.getObservables', { safe: true, destructive: false }],
    ['cases.getAllObservables', { safe: true, destructive: false }],
    ['cases.deleteCases', { safe: false, destructive: true }],
    ['security.findEndpointArtifacts', { safe: true, destructive: false }],
    ['security.searchIntegrationKnowledge', { safe: true, destructive: false }],
    ['security.resolveEndpointHosts', { safe: true, destructive: false }],
    ['security.getEndpointHostDiagnostics', { safe: true, destructive: false }],
    ['security.getEndpointPackageStatus', { safe: true, destructive: false }],
    ['security.getEndpointInventoryCounts', { safe: true, destructive: false }],
    ['security.finalizeTroubleshootingDiagnosis', { safe: true, destructive: false }],
    ['security.getEndpointPolicyFieldReference', { safe: true, destructive: false }],
    ['security.listEndpointPolicies', { safe: true, destructive: false }],
    ['security.getEndpointPolicy', { safe: true, destructive: false }],
    ['security.getEndpointPolicyBaseline', { safe: true, destructive: false }],
    ['security.compareEndpointPolicies', { safe: true, destructive: false }],
    ['security.getEndpointPolicyRolloutStatus', { safe: true, destructive: false }],
    ['security.assessEndpointPolicyChange', { safe: true, destructive: false }],
    ['security.applyEndpointPolicyChange', { safe: false, destructive: true }],
    ['http', { safe: false, destructive: false }],
    ['elasticsearch.request', { safe: false, destructive: false }],
  ])('classifies %s', (stepType, expected) => {
    expect(getStepRisk(stepType, specProvider)).toEqual(expected);
  });

  it.each([
    ['elasticsearch.search', true, false, 'search'],
    ['elasticsearch.indices.create', false, false, 'indices.create'],
    ['elasticsearch.indices.delete', false, true, 'indices.delete'],
    ['elasticsearch.index', false, true, 'index'],
  ])('uses the execute_api registry flag for %s', (stepType, safe, destructive, api) => {
    expect(getStepRisk(stepType, specProvider)).toEqual({
      safe,
      destructive,
      api: { target: 'elasticsearch', api },
    });
  });

  it.each([
    ['kibana.getCase', true, 'cases.get-case'],
    ['kibana.streams.list', true, 'streams.get-streams'],
    ['kibana.SetAlertsStatus', false, 'security-detections-api.set-alerts-status'],
    ['kibana.createCase', false, 'cases.create-case'],
  ])('matches %s to its Kibana registry entry by method and path', (stepType, safe, api) => {
    expect(getStepRisk(stepType, specProvider)).toMatchObject({
      safe,
      api: { target: 'kibana', api },
    });
  });

  describe('connector steps from the actions plugin', () => {
    it.each([
      ['slack2.listChannels', { safe: true, destructive: false }],
      ['slack2.postMessage', { safe: false, destructive: false }],
      ['catalog-only.listThings', { safe: true, destructive: false }],
      ['catalog-only.deleteThing', { safe: false, destructive: true }],
    ])('classifies %s by its action scope', (stepType, expected) => {
      expect(getStepRisk(stepType, specProvider)).toEqual(expected);
    });

    it.each(['catalog-only.unknownAction', 'unknown-connector.listThings'])(
      'fails closed for %s',
      (stepType) => {
        expect(getStepRisk(stepType, specProvider)).toEqual({ safe: false, destructive: false });
      }
    );
  });

  describe('KIBANA_STEP_APIS', () => {
    const contracts = getKibanaConnectors();

    it('maps every generated kibana step', () => {
      expect([...KIBANA_STEP_APIS.keys()].sort()).toEqual(contracts.map(({ type }) => type).sort());
    });

    it.each(contracts.map((contract) => [contract.type, contract] as const))(
      'maps %s to a registry API with the same method and path',
      async (stepType, { methods, patterns }) => {
        const { definition } = await kibanaRegistry.loadApi(KIBANA_STEP_APIS.get(stepType) ?? '');
        expect(methods).toContain(definition.method.toUpperCase());
        expect(patterns.map(normalizePath)).toContain(normalizePath(definition.path));
      }
    );
  });
});

describe('findUnsafeSteps', () => {
  it('asks for a wait step only when it sends messages through channels', () => {
    const yaml = `name: wait
triggers:
  - type: manual
steps:
  - name: ask_in_kibana
    type: waitForInput
    with:
      message: Which index?
  - name: ask_in_slack
    type: waitForApproval
    with:
      message: Approve?
      channels:
        slack_api:
          connector-id: slack-api-1
          channels: ['#alerts']
`;
    const result = getWorkflowSteps(yaml);
    const steps = 'steps' in result ? result.steps : [];
    expect(
      findUnsafeSteps(steps, createNonInteractiveConfig(), specProvider).map(({ step, risk }) => [
        step.stepId,
        risk,
      ])
    ).toEqual([['ask_in_slack', { safe: false, destructive: false }]]);
  });
});

describe('getWorkflowSteps', () => {
  it('resolves YAML aliases in step names and types', () => {
    const yaml = `name: alias
triggers:
  - type: manual
steps:
  - name: &delete_type elasticsearch.indices.delete
    type: *delete_type
    with:
      index: test-x
`;
    expect(getWorkflowSteps(yaml)).toEqual({
      steps: [
        expect.objectContaining({
          stepId: 'elasticsearch.indices.delete',
          stepType: 'elasticsearch.indices.delete',
        }),
      ],
    });
  });

  it('resolves child steps shared through a YAML alias', () => {
    const yaml = `name: alias
consts:
  children: &children
    - name: drop
      type: elasticsearch.indices.delete
      with:
        index: test-x
triggers:
  - type: manual
steps:
  - name: loop
    type: foreach
    foreach: '[1]'
    steps: *children
`;
    const result = getWorkflowSteps(yaml);
    const steps = 'steps' in result ? result.steps : [];
    expect(steps.map(({ stepId, stepType }) => [stepId, stepType])).toEqual([
      ['drop', 'elasticsearch.indices.delete'],
      ['loop', 'foreach'],
    ]);
  });

  it('returns an error for a recursive alias', () => {
    expect(getWorkflowSteps('name: &a\n  b: *a\n')).toEqual({
      error: 'Workflow YAML has a recursive alias.',
    });
  });

  it('returns an error when expanding the aliases would build a huge document', () => {
    const laughs = [
      'a: &a [x, x, x, x, x, x, x, x, x, x]',
      ...'bcdefghij'.split('').map((key, i) => {
        const prev = 'abcdefghij'[i];
        return `${key}: &${key} [*${prev}, *${prev}, *${prev}, *${prev}, *${prev}, *${prev}, *${prev}, *${prev}, *${prev}, *${prev}]`;
      }),
    ].join('\n');
    expect(getWorkflowSteps(laughs)).toEqual({
      error: expect.stringContaining('Workflow YAML aliases cannot be expanded'),
    });
  });
});
