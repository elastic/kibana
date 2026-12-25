/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { LineCounter, parseDocument } from 'yaml';
import { buildWorkflowLookup, getValueFromValueNode, inspectStep } from './build_workflow_lookup';

describe('inspectStep', () => {
  describe('simple step parsing', () => {
    it('should parse a step with name and type', () => {
      const yaml = `
steps:
  - name: step1
    type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result).toHaveProperty('step1');
      expect(result.step1.stepId).toBe('step1');
      expect(result.step1.stepType).toBe('console');
      expect(result.step1.stepYamlNode).toBeDefined();
      expect(result.step1.lineStart).toBeGreaterThan(0);
      expect(result.step1.lineEnd).toBeGreaterThanOrEqual(result.step1.lineStart);
      expect(result.step1.parentStepId).toBeUndefined();
    });

    it('should not include step without name', () => {
      const yaml = `
steps:
  - type: console
    message: "test"
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result).toEqual({});
    });

    it('should not include step without type', () => {
      const yaml = `
steps:
  - name: step1
    message: "test"
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result).toEqual({});
    });

    it('should not include step with an empty type', () => {
      const yaml = `
steps:
  - name: step1
    type:
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result).toEqual({});
    });

    it.each(['0', '1', '1.5', 'true', 'false'])('should keep type: %s as a string', (type) => {
      const yaml = `
steps:
  - name: step1
    type: ${type}
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.step1.stepType).toBe(type);
    });
  });

  describe('step properties', () => {
    it('should collect simple properties', () => {
      const yaml = `
steps:
  - name: step1
    type: console
    message: "Hello"
    enabled: true
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.step1.propInfos).toHaveProperty('message');
      expect(result.step1.propInfos).toHaveProperty('enabled');
      expect(result.step1.propInfos.message.path).toEqual(['message']);
      expect(getValueFromValueNode(result.step1.propInfos.message.valueNode)).toBe('Hello');
      expect(getValueFromValueNode(result.step1.propInfos.enabled.valueNode)).toBe(true);
    });

    it('should collect nested properties in with block', () => {
      const yaml = `
steps:
  - name: step1
    type: console
    with:
      message: "Hello"
      level: "info"
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect('with.message' in result.step1.propInfos).toBe(true);
      expect('with.level' in result.step1.propInfos).toBe(true);
      expect(result.step1.propInfos['with.message'].path).toEqual(['with', 'message']);
      expect(getValueFromValueNode(result.step1.propInfos['with.message'].valueNode)).toBe('Hello');
      expect(getValueFromValueNode(result.step1.propInfos['with.level'].valueNode)).toBe('info');
    });

    it('should exclude steps, else, and fallback from propInfos', () => {
      const yaml = `
steps:
  - name: step1
    type: if
    steps:
      - name: nested_step
        type: console
    else:
      - name: else_step
        type: console
    fallback:
      - name: fallback_step
        type: console
    message: "test"
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.step1.propInfos).not.toHaveProperty('steps');
      expect(result.step1.propInfos).not.toHaveProperty('else');
      expect(result.step1.propInfos).not.toHaveProperty('fallback');
      expect(result.step1.propInfos).toHaveProperty('message');
    });

    it('should collect deeply nested properties', () => {
      const yaml = `
steps:
  - name: step1
    type: console
    config:
      settings:
        timeout: 5000
        retries: 3
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect('config.settings.timeout' in result.step1.propInfos).toBe(true);
      expect('config.settings.retries' in result.step1.propInfos).toBe(true);
      expect(result.step1.propInfos['config.settings.timeout'].path).toEqual([
        'config',
        'settings',
        'timeout',
      ]);
      expect(
        getValueFromValueNode(result.step1.propInfos['config.settings.timeout'].valueNode)
      ).toBe(5000);
    });
  });

  describe('parent step ID', () => {
    it('should set parentStepId when provided', () => {
      const yaml = `
steps:
  - name: parent_step
    type: if
    steps:
      - name: child_step
        type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.parent_step).toBeDefined();
      expect(result.parent_step.parentStepId).toBeUndefined();

      expect(result.child_step).toBeDefined();
      expect(result.child_step.parentStepId).toBe('parent_step');
    });

    it('should set parentStepId for nested steps in else block', () => {
      const yaml = `
steps:
  - name: if_step
    type: if
    condition: "{{ true }}"
    else:
      - name: else_step
        type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.if_step).toBeDefined();
      expect(result.else_step).toBeDefined();
      expect(result.else_step.parentStepId).toBe('if_step');
    });

    it('should set parentStepId for nested steps in fallback block', () => {
      const yaml = `
steps:
  - name: try_step
    type: try
    steps:
      - name: try_step_content
        type: console
    fallback:
      - name: fallback_step
        type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.try_step).toBeDefined();
      expect(result.try_step_content).toBeDefined();
      expect(result.try_step_content.parentStepId).toBe('try_step');
      expect(result.fallback_step).toBeDefined();
      expect(result.fallback_step.parentStepId).toBe('try_step');
    });

    it('should set parentStepId for deeply nested steps', () => {
      const yaml = `
steps:
  - name: level1
    type: if
    steps:
      - name: level2
        type: foreach
        steps:
          - name: level3
            type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.level1).toBeDefined();
      expect(result.level1.parentStepId).toBeUndefined();

      expect(result.level2).toBeDefined();
      expect(result.level2.parentStepId).toBe('level1');

      expect(result.level3).toBeDefined();
      expect(result.level3.parentStepId).toBe('level2');
    });
  });

  describe('multiple steps', () => {
    it('should parse multiple steps in a sequence', () => {
      const yaml = `
steps:
  - name: step1
    type: console
  - name: step2
    type: console
  - name: step3
    type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(Object.keys(result)).toHaveLength(3);
      expect(result).toHaveProperty('step1');
      expect(result).toHaveProperty('step2');
      expect(result).toHaveProperty('step3');
      expect(result.step1.stepType).toBe('console');
      expect(result.step2.stepType).toBe('console');
      expect(result.step3.stepType).toBe('console');
    });

    it('should handle steps with different types', () => {
      const yaml = `
steps:
  - name: console_step
    type: console
  - name: if_step
    type: if
  - name: foreach_step
    type: foreach
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.console_step.stepType).toBe('console');
      expect(result.if_step.stepType).toBe('if');
      expect(result.foreach_step.stepType).toBe('foreach');
    });
  });

  describe('nested steps', () => {
    it('should parse nested steps in if statement', () => {
      const yaml = `
steps:
  - name: if_step
    type: if
    condition: "{{ true }}"
    steps:
      - name: nested_step
        type: console
        message: "inside if"
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.if_step).toBeDefined();
      expect(result.nested_step).toBeDefined();
      expect(result.nested_step.parentStepId).toBe('if_step');

      expect(result.nested_step.propInfos).toHaveProperty('message');
      expect(getValueFromValueNode(result.nested_step.propInfos.message.valueNode)).toBe(
        'inside if'
      );
    });

    it('should parse nested steps in foreach loop', () => {
      const yaml = `
steps:
  - name: foreach_step
    type: foreach
    foreach: "{{ items }}"
    steps:
      - name: loop_body
        type: console
        message: "{{ item }}"
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.foreach_step).toBeDefined();
      expect(result.loop_body).toBeDefined();
      expect(result.loop_body.parentStepId).toBe('foreach_step');
      expect(result.loop_body.propInfos).toHaveProperty('message');
    });
  });

  describe('edge cases', () => {
    it('should handle empty steps array', () => {
      const yaml = `
steps: []
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result).toEqual({});
    });

    it('should handle steps with only name and type', () => {
      const yaml = `
steps:
  - name: minimal_step
    type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.minimal_step).toBeDefined();
      expect(result.minimal_step.propInfos).toHaveProperty('name');
      expect(result.minimal_step.propInfos).toHaveProperty('type');
    });

    it('should handle step with empty with block', () => {
      const yaml = `
steps:
  - name: step1
    type: console
    with: {}
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.step1).toBeDefined();
      expect(result.step1.propInfos).toHaveProperty('name');
      expect(result.step1.propInfos).toHaveProperty('type');
      expect(result.step1.stepId).toBe('step1');
      expect(result.step1.stepType).toBe('console');
    });

    it('should calculate correct line positions', () => {
      const yaml = `
steps:
  - name: step1
    type: console
    message: "test"
    enabled: true
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.step1.lineStart).toBeGreaterThan(0);
      expect(result.step1.lineEnd).toBeGreaterThanOrEqual(result.step1.lineStart);
      expect(result.step1.lineStart).toBe(3);
    });

    it('should handle step with special characters in name', () => {
      const yaml = `
steps:
  - name: step-with-dashes_and_underscores.123
    type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result['step-with-dashes_and_underscores.123']).toBeDefined();
      expect(result['step-with-dashes_and_underscores.123'].stepId).toBe(
        'step-with-dashes_and_underscores.123'
      );
    });

    it('should preserve stepYamlNode reference', () => {
      const yaml = `
steps:
  - name: step1
    type: console
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      const stepNode = stepsNode.items[0];
      expect(result.step1.stepYamlNode).toBe(stepNode);
    });
  });

  describe('complex workflow structures', () => {
    it('should handle if-else-fallback structure', () => {
      const yaml = `
steps:
  - name: if_step
    type: if
    condition: "{{ value }}"
    steps:
      - name: true_branch
        type: console
        message: "true"
    else:
      - name: false_branch
        type: console
        message: "false"
    fallback:
      - name: error_branch
        type: console
        message: "error"
    timeout: 5000
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.if_step).toBeDefined();
      expect(result.if_step.propInfos).toHaveProperty('condition');
      expect(result.if_step.propInfos).toHaveProperty('timeout');
      expect(result.if_step.propInfos).not.toHaveProperty('steps');
      expect(result.if_step.propInfos).not.toHaveProperty('else');
      expect(result.if_step.propInfos).not.toHaveProperty('fallback');

      expect(result.true_branch).toBeDefined();
      expect(result.false_branch).toBeDefined();
      expect(result.error_branch).toBeDefined();
    });

    it('should handle deeply nested step hierarchies', () => {
      const yaml = `
steps:
  - name: level1
    type: if
    steps:
      - name: level2
        type: foreach
        steps:
          - name: level3
            type: if
            steps:
              - name: level4
                type: console
                message: "deeply nested"
`;
      const lineCounter = new LineCounter();
      const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
      const stepsNode = (yamlDocument.contents as any).get('steps');
      const result = inspectStep(stepsNode, lineCounter);

      expect(result.level1).toBeDefined();
      expect(result.level1.parentStepId).toBeUndefined();

      expect(result.level2).toBeDefined();
      expect(result.level2.parentStepId).toBe('level1');

      expect(result.level3).toBeDefined();
      expect(result.level3.parentStepId).toBe('level2');

      expect(result.level4).toBeDefined();
      expect(result.level4.parentStepId).toBe('level3');
      expect(result.level4.propInfos).toHaveProperty('message');
    });
  });
});

describe('buildWorkflowLookup trigger line positions', () => {
  it('sets triggersLineStart and triggersLineEnd for a single trigger', () => {
    const yaml = `
name: test
triggers:
  - type: manual
steps:
  - name: step1
    type: console
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const result = buildWorkflowLookup(yamlDocument, lineCounter);

    // triggersNode starts at line 4 (the "  - type: manual" line)
    expect(result.triggersLineStart).toBe(4);
    // single-line trigger — start and end are the same line
    expect(result.triggersLineEnd).toBe(4);
  });

  it('sets triggersLineEnd to the last line of a multi-trigger block', () => {
    const yaml = `
name: test
triggers:
  - type: manual
  - type: scheduled
    every: 1h
steps:
  - name: step1
    type: console
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const result = buildWorkflowLookup(yamlDocument, lineCounter);

    expect(result.triggersLineStart).toBe(4);
    // multi-line block — triggersLineEnd must cover all trigger items
    expect(result.triggersLineEnd).toBeGreaterThan(result.triggersLineStart!);
  });

  it('leaves triggersLineStart and triggersLineEnd undefined when there are no triggers', () => {
    const yaml = `
name: test
steps:
  - name: step1
    type: console
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const result = buildWorkflowLookup(yamlDocument, lineCounter);

    expect(result.triggersLineStart).toBeUndefined();
    expect(result.triggersLineEnd).toBeUndefined();
  });
});

describe('buildWorkflowLookup', () => {
  it('should build a workflow lookup from a yaml string', () => {
    const yaml = `
name: test
steps:
  - name: step1
    type: console
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const result = buildWorkflowLookup(yamlDocument, lineCounter);
    expect(result).toMatchObject({
      steps: {
        step1: {
          stepId: 'step1',
          stepType: 'console',
        },
      },
    });
  });

  it('assigns distinct branchKey paths to steps in different switch cases', () => {
    const yaml = `
name: test
steps:
  - name: router
    type: switch
    cases:
      - match: "a"
        steps:
          - name: case-a-step
            type: http
      - match: "b"
        steps:
          - name: case-b-step
            type: http
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const result = buildWorkflowLookup(yamlDocument, lineCounter);

    expect(result.steps['case-a-step']).toBeDefined();
    expect(result.steps['case-b-step']).toBeDefined();
    // Before the fix, both steps would inherit the parent's branchKey ('steps' or
    // undefined) and produce the same branchId in the minimap. Now they differ.
    const branchIdA = `${result.steps['case-a-step'].parentStepId ?? ''}:${
      result.steps['case-a-step'].branchKey ?? ''
    }`;
    const branchIdB = `${result.steps['case-b-step'].parentStepId ?? ''}:${
      result.steps['case-b-step'].branchKey ?? ''
    }`;
    expect(branchIdA).not.toBe(branchIdB);
    expect(result.steps['case-a-step'].branchKey).toBe('cases[0].steps');
    expect(result.steps['case-b-step'].branchKey).toBe('cases[1].steps');
  });

  it('records the document path of every step', () => {
    const yaml = `
name: test
steps:
  - name: first
    type: http
  - name: loop
    type: foreach
    foreach: "{{ items }}"
    steps:
      - name: inner
        type: http
        on-failure:
          fallback:
            - name: recover
              type: console
  - name: router
    type: switch
    cases:
      - match: "a"
        steps:
          - name: case-a-step
            type: http
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const { steps } = buildWorkflowLookup(yamlDocument, lineCounter);

    expect(
      Object.fromEntries(Object.values(steps).map(({ stepId, path }) => [stepId, path]))
    ).toEqual({
      first: ['steps', 0],
      loop: ['steps', 1],
      inner: ['steps', 1, 'steps', 0],
      recover: ['steps', 1, 'steps', 0, 'on-failure', 'fallback', 0],
      router: ['steps', 2],
      'case-a-step': ['steps', 2, 'cases', 0, 'steps', 0],
    });
  });

  it('includes the workflow-level fallback steps from settings', () => {
    const yaml = `
name: test
settings:
  on-failure:
    fallback:
      - name: notify
        type: console
steps:
  - name: first
    type: http
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const { steps, stepsLineStart } = buildWorkflowLookup(yamlDocument, lineCounter);

    expect(steps.notify).toMatchObject({
      path: ['settings', 'on-failure', 'fallback', 0],
      branchKey: 'on-failure.fallback',
      parentStepId: undefined,
    });
    expect(stepsLineStart).toBe(steps.first.lineStart);
  });

  it('does not treat step-shaped data under step properties as steps', () => {
    const yaml = `
name: test
steps:
  - name: search
    type: elasticsearch.esql.query
    with:
      query: FROM logs-*
  - name: post
    type: http
    with:
      body:
        name: search
        type: example
    retry:
      name: retry-config
      type: fixed
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const { steps } = buildWorkflowLookup(yamlDocument, lineCounter);

    expect(Object.keys(steps)).toEqual(['search', 'post']);
    expect(steps.search.stepType).toBe('elasticsearch.esql.query');
  });

  it('should not treat inputs as steps', () => {
    const yaml = `
name: test
inputs:
  - name: people
    type: array
    default:
      - alice
      - bob
  - name: greeting
    type: string
    default: Hello
steps:
  - name: step1
    type: console
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const result = buildWorkflowLookup(yamlDocument, lineCounter);

    expect(Object.keys(result.steps)).toHaveLength(1);
    expect(result.steps).toHaveProperty('step1');
    expect(result.steps).not.toHaveProperty('people');
    expect(result.steps).not.toHaveProperty('greeting');
    expect(result.steps.step1.stepId).toBe('step1');
    expect(result.steps.step1.stepType).toBe('console');
  });

  it('assigns distinct branchKey paths to on-failure.fallback vs iteration-on-failure.fallback on the same loop step', () => {
    // Regression for the bug where both fallback sequences collapsed to
    // branchKey='fallback', causing nesting_info to merge them into a single rail.
    // A loop step legally declares both on-failure and iteration-on-failure (schema
    // makes both independently optional); each produces a distinct branchKey.
    const yaml = `
name: test
steps:
  - name: loop
    type: foreach
    foreach: items
    steps:
      - name: body-step
        type: http
    on-failure:
      fallback:
        - name: step-on-failure
          type: http
    iteration-on-failure:
      fallback:
        - name: step-iteration-on-failure
          type: http
`;
    const lineCounter = new LineCounter();
    const yamlDocument = parseDocument(yaml, { lineCounter, keepSourceTokens: true });
    const result = buildWorkflowLookup(yamlDocument, lineCounter);

    const onFailureStep = result.steps['step-on-failure'];
    const iterationOnFailureStep = result.steps['step-iteration-on-failure'];

    expect(onFailureStep).toBeDefined();
    expect(iterationOnFailureStep).toBeDefined();

    // Both belong to the same parent step.
    expect(onFailureStep.parentStepId).toBe('loop');
    expect(iterationOnFailureStep.parentStepId).toBe('loop');

    // The branchKey must be distinct so nesting_info draws two separate rails.
    expect(onFailureStep.branchKey).not.toBe(iterationOnFailureStep.branchKey);
    expect(onFailureStep.branchKey).toBe('on-failure.fallback');
    expect(iterationOnFailureStep.branchKey).toBe('iteration-on-failure.fallback');
  });

  it('keeps a step named __proto__', () => {
    const yaml = `
steps:
  - name: __proto__
    type: elasticsearch.indices.delete
    steps:
      - name: child
        type: console
`;
    const lineCounter = new LineCounter();
    const result = buildWorkflowLookup(parseDocument(yaml, { lineCounter }), lineCounter);

    expect(Object.keys(result.steps).sort()).toEqual(['__proto__', 'child']);
    expect(result.steps.__proto__.stepType).toBe('elasticsearch.indices.delete');
    expect(result.steps.child.parentStepId).toBe('__proto__');
  });
});
