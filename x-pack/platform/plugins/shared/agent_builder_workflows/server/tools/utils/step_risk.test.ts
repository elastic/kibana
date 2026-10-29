/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findUnsafeSteps, getStepRisk, getWorkflowSteps } from './step_risk';

describe('getStepRisk', () => {
  it.each([
    ['console', { safe: true, destructive: false }],
    ['waitForInput', { safe: true, destructive: false }],
    ['workflow.execute', { safe: false, destructive: false }],
    ['cases.getCase', { safe: true, destructive: false }],
    ['cases.deleteCases', { safe: false, destructive: true }],
    ['http', { safe: false, destructive: false }],
    ['elasticsearch.request', { safe: false, destructive: false }],
    ['elasticsearch.search', { safe: true, destructive: false }],
    ['elasticsearch.indices.create', { safe: false, destructive: false }],
    ['elasticsearch.indices.delete', { safe: false, destructive: true }],
    ['kibana.getCase', { safe: true, destructive: false }],
    ['kibana.createCase', { safe: false, destructive: false }],
    ['slack2.searchMessages', { safe: true, destructive: false }],
    ['slack2.sendMessage', { safe: false, destructive: false }],
  ])('classifies %s', (stepType, expected) => {
    expect(getStepRisk(stepType)).toEqual(expected);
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
      findUnsafeSteps(steps).map(({ step, risk }) => [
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
