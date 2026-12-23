/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createWorkflowLiquidEngine } from '@kbn/workflows';
import type { ConnectorContractUnion, WorkflowYaml } from '@kbn/workflows';
import { WorkflowGraph } from '@kbn/workflows/graph';
import { SEARCH_CONTRACT } from '@kbn/workflows/spec/elasticsearch/overrides/elasticsearch.search';
import { GET_CASE_CONTRACT } from '@kbn/workflows/spec/kibana/generated/kibana.get_case.gen';
import type { WorkflowContextRegistry } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';
import type { DataReferenceItem } from './build_data_reference_catalog';
import {
  buildDataReferenceCatalog,
  flattenDataReferenceLeaves,
  formatDataReferenceToken,
  isDataReferenceDraggable,
  isDataReferenceEntity,
  isDataReferenceExpandable,
  isDataReferenceInsertable,
  overlayValueSample,
  referencePathOfToken,
  toReferenceIconType,
} from './build_data_reference_catalog';
import {
  getAllDocumentOrderSteps,
  getDocumentOrderPredecessors,
} from './get_document_order_predecessors';
import { getStepScope, getWorkflowEndScope } from './get_step_scope';

const emptyRegistry: WorkflowContextRegistry = {
  getStepOutput: () => undefined,
  getConnector: () => undefined,
  getTriggerDefinition: () => undefined,
};

// The engine the workflow runs templates with, to check that a written path resolves.
const liquid = createWorkflowLiquidEngine();

describe('getDocumentOrderPredecessors', () => {
  it('returns only earlier steps in document order', () => {
    const steps = [
      { name: 'a', type: 'console' },
      { name: 'b', type: 'http' },
      { name: 'c', type: 'console' },
    ];
    expect(getDocumentOrderPredecessors(steps, 'c').map((s) => s.name)).toEqual(['a', 'b']);
    expect(getDocumentOrderPredecessors(steps, 'a')).toEqual([]);
  });

  it('includes parents before nested children', () => {
    const steps = [
      {
        name: 'gate',
        type: 'if',
        steps: [{ name: 'then_step', type: 'console' }],
        else: [{ name: 'else_step', type: 'console' }],
      },
      { name: 'after', type: 'console' },
    ];
    expect(getDocumentOrderPredecessors(steps, 'then_step').map((s) => s.name)).toEqual(['gate']);
    expect(getDocumentOrderPredecessors(steps, 'after').map((s) => s.name)).toEqual([
      'gate',
      'then_step',
      'else_step',
    ]);
  });

  it('leaves out the steps of branches that cannot run before the step', () => {
    const steps = [
      { name: 'start', type: 'console' },
      {
        name: 'gate',
        type: 'if',
        steps: [{ name: 'then_step', type: 'console' }],
        else: [{ name: 'else_step', type: 'console' }],
      },
      {
        name: 'pick',
        type: 'switch',
        cases: [
          { match: 'a', steps: [{ name: 'case_a', type: 'console' }] },
          { match: 'b', steps: [{ name: 'case_b', type: 'console' }] },
        ],
        default: [{ name: 'fallback_case', type: 'console' }],
      },
      {
        name: 'fan',
        type: 'parallel',
        branches: [
          { name: 'left', steps: [{ name: 'left_step', type: 'console' }] },
          { name: 'right', steps: [{ name: 'right_step', type: 'console' }] },
        ],
      },
    ];
    const names = (stepName: string) =>
      getDocumentOrderPredecessors(steps, stepName).map((s) => s.name);

    // The other arm of the current step's `if` never runs before it.
    expect(names('else_step')).toEqual(['start', 'gate']);
    // Both arms of an earlier `if` may have run; the sibling arm of the current one never does.
    expect(names('case_b')).toEqual(['start', 'gate', 'then_step', 'else_step', 'pick']);
    expect(names('fallback_case')).toEqual(['start', 'gate', 'then_step', 'else_step', 'pick']);
    expect(names('right_step')).toEqual([
      'start',
      'gate',
      'then_step',
      'else_step',
      'pick',
      'case_a',
      'case_b',
      'fallback_case',
      'fan',
    ]);
  });

  describe('fallback steps', () => {
    const steps = [
      { name: 'a', type: 'console' },
      {
        name: 'b',
        type: 'console',
        'on-failure': { fallback: [{ name: 'recover', type: 'console' }] },
      },
      { name: 'c', type: 'console' },
      {
        name: 'each',
        type: 'foreach',
        steps: [{ name: 'body', type: 'console' }],
        'iteration-on-failure': { fallback: [{ name: 'skip', type: 'console' }] },
      },
      { name: 'after', type: 'console' },
    ];
    const names = (stepName: string) =>
      getDocumentOrderPredecessors(steps, stepName).map((s) => s.name);

    it('does not offer steps that come after the step that failed', () => {
      expect(names('recover')).toEqual(['a', 'b']);
    });

    it('keeps the body of the loop whose iteration failed', () => {
      expect(names('skip')).toEqual(['a', 'b', 'recover', 'c', 'each', 'body']);
    });

    it('offers the steps of a fallback to the steps that follow it', () => {
      expect(names('c')).toEqual(['a', 'b', 'recover']);
      expect(names('after')).toEqual(['a', 'b', 'recover', 'c', 'each', 'body', 'skip']);
    });

    it('lists fallback steps when scoping to the whole workflow', () => {
      expect(getAllDocumentOrderSteps(steps).map((s) => s.name)).toEqual([
        'a',
        'b',
        'recover',
        'c',
        'each',
        'body',
        'skip',
        'after',
      ]);
    });
  });
});

describe('buildDataReferenceCatalog', () => {
  const definition = {
    name: 'Demo',
    triggers: [{ type: 'manual' }],
    consts: { region: 'us-east-1', tags: ['a', 'b'], nothing: null },
    steps: [
      { name: 'first', type: 'console', with: { message: 'hi' } },
      { name: 'second', type: 'console', with: { message: 'yo' } },
    ],
  } as unknown as WorkflowYaml;

  it('scopes steps to document-order predecessors; empty on the first step', () => {
    const early = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'first',
      connectors: [],
    });
    const earlySteps = early.groups.find((g) => g.id === 'steps');
    expect(earlySteps?.items).toEqual([]);
    expect(earlySteps?.emptyMessage).toMatch(/No earlier steps/);

    const late = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'second',
      connectors: [],
    });
    const stepsGroup = late.groups.find((g) => g.id === 'steps');
    expect(stepsGroup?.items).toHaveLength(1);
    expect(stepsGroup?.items[0]).toMatchObject({
      path: 'steps.first.output',
      label: 'first',
      isEntity: true,
      drillable: true,
    });
    expect(isDataReferenceInsertable(stepsGroup!.items[0])).toBe(false);
    expect(isDataReferenceExpandable(stepsGroup!.items[0])).toBe(true);
    expect(isDataReferenceDraggable(stepsGroup!.items[0])).toBe(false);
    // Untyped / opaque outputs: one insertable object leaf under the entity.
    expect(stepsGroup?.items[0].children?.[0]).toMatchObject({
      path: 'steps.first.output',
      typeLabel: 'unknown',
      drillable: false,
      note: expect.stringMatching(/does not declare output fields/),
    });
    expect(isDataReferenceDraggable(stepsGroup!.items[0].children![0])).toBe(true);
    expect(isDataReferenceInsertable(stepsGroup!.items[0].children![0])).toBe(true);
  });

  it('writes a step name that is not a plain identifier as a bracket path Liquid can resolve', () => {
    const named = {
      name: 'Demo',
      triggers: [{ type: 'manual' }],
      steps: [
        { name: 'Fetch user', type: 'console', with: { message: 'hi' } },
        { name: 'my-step', type: 'console', with: { message: 'hi' } },
        { name: 'next', type: 'console', with: { message: 'yo' } },
      ],
    } as unknown as WorkflowYaml;
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition: named,
      currentStepName: 'next',
      connectors: [],
    });
    const paths = catalog.groups.find((g) => g.id === 'steps')?.items.map((i) => i.path);

    expect(paths).toEqual(['steps["Fetch user"].output', 'steps.my-step.output']);
    const rendered = liquid.parseAndRenderSync(`{{ ${paths?.[0]} }}`, {
      steps: { 'Fetch user': { output: 'resolved' } },
    });
    expect(rendered).toBe('resolved');
  });

  it('includes every step when stepsScope is allSteps', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'first',
      connectors: [],
      stepsScope: 'allSteps',
    });
    const stepsGroup = catalog.groups.find((g) => g.id === 'steps');
    expect(stepsGroup?.items.map((i) => i.label)).toEqual(['first', 'second']);
    expect(stepsGroup?.description).toMatch(/evaluated after the run finishes/);
  });

  it('nests consts under Workflow context as a consts parent', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'second',
      connectors: [],
    });
    expect(catalog.groups.map((g) => g.id)).toEqual(['triggers', 'steps', 'context']);

    const context = catalog.groups.find((g) => g.id === 'context');
    const constsParent = context?.items.find((i) => i.path === 'consts');
    expect(constsParent).toMatchObject({
      label: 'consts',
      typeLabel: 'object',
      drillable: true,
    });
    expect(isDataReferenceInsertable(constsParent!)).toBe(false);
    expect(isDataReferenceDraggable(constsParent!)).toBe(false);

    const region = constsParent?.children?.find((i) => i.path === 'consts.region');
    expect(region).toMatchObject({
      label: 'region',
      subtitle: 'us-east-1',
      typeLabel: 'string',
      originLabel: 'Workflow context',
    });
    expect(isDataReferenceDraggable(region!)).toBe(true);
    expect(constsParent?.children?.find((i) => i.path === 'consts.tags')?.typeLabel).toBe('array');
    expect(constsParent?.children?.find((i) => i.path === 'consts.nothing')?.typeLabel).toBe(
      'null'
    );

    expect(context?.items.find((i) => i.path === 'kibanaUrl')).toMatchObject({
      label: 'kibanaUrl',
      typeLabel: 'string',
    });
    expect(context?.items.find((i) => i.path === 'kibanaUrl')?.subtitle).toBeUndefined();

    const workflow = context?.items.find((i) => i.path === 'workflow');
    expect(workflow?.drillable).toBe(true);
    expect(isDataReferenceInsertable(workflow!)).toBe(false);
    expect(isDataReferenceDraggable(workflow!)).toBe(false);
    const workflowId = workflow?.children?.find((c) => c.path === 'workflow.id');
    expect(isDataReferenceDraggable(workflowId!)).toBe(true);
  });

  it('preserves execution.effectiveIdentity service-account fields in the Workflow context group', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'second',
      connectors: [],
    });
    const context = catalog.groups.find((g) => g.id === 'context');
    const execution = context?.items.find((i) => i.path === 'execution');
    const effectiveIdentity = execution?.children?.find(
      (i) => i.path === 'execution.effectiveIdentity'
    );

    expect(effectiveIdentity?.drillable).toBe(true);
    const leafPaths = flattenDataReferenceLeaves(effectiveIdentity?.children ?? []).map(
      (item) => item.path
    );
    expect(leafPaths).toEqual(
      expect.arrayContaining([
        'execution.effectiveIdentity.type',
        'execution.effectiveIdentity.id',
        'execution.effectiveIdentity.inheritedFrom.workloadId',
      ])
    );
    expect(leafPaths.filter((path) => path === 'execution.effectiveIdentity.type')).toHaveLength(1);
  });

  it('keeps non-discriminated union outputs insertable for kibana.getCase and elasticsearch.search', () => {
    const connectorWorkflow = {
      name: 'Connector unions',
      triggers: [{ type: 'manual' }],
      steps: [
        { name: 'get_case', type: 'kibana.getCase', with: { caseId: 'case-1' } },
        { name: 'search', type: 'elasticsearch.search', with: { index: 'logs-*' } },
        { name: 'after', type: 'console', with: { message: 'done' } },
      ],
    } as unknown as WorkflowYaml;

    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition: connectorWorkflow,
      currentStepName: 'after',
      connectors: [
        GET_CASE_CONTRACT as unknown as ConnectorContractUnion,
        SEARCH_CONTRACT as unknown as ConnectorContractUnion,
      ],
    });
    const stepsGroup = catalog.groups.find((g) => g.id === 'steps');
    const getCaseStep = stepsGroup?.items.find((i) => i.path === 'steps.get_case.output');
    const searchStep = stepsGroup?.items.find((i) => i.path === 'steps.search.output');

    const getCaseLeaves = flattenDataReferenceLeaves(getCaseStep?.children ?? []);
    const assignees = getCaseLeaves.find((item) => item.path === 'steps.get_case.output.assignees');
    expect(assignees).toBeDefined();
    expect(isDataReferenceInsertable(assignees!)).toBe(true);
    expect(
      getCaseLeaves.find((item) => item.path === 'steps.get_case.output.assignees.uid')
    ).toBeUndefined();
    expect(
      liquid.parseAndRenderSync(`{{ ${assignees!.path} | json }}`, {
        steps: { get_case: { output: { assignees: [{ uid: 'u_alice' }] } } },
      })
    ).toBe('[{"uid":"u_alice"}]');

    const searchLeaves = flattenDataReferenceLeaves(searchStep?.children ?? []);
    const hitsTotal = searchLeaves.find((item) => item.path === 'steps.search.output.hits.total');
    expect(hitsTotal).toBeDefined();
    expect(isDataReferenceInsertable(hitsTotal!)).toBe(true);
    expect(
      liquid.parseAndRenderSync(`{{ ${hitsTotal!.path} }}`, {
        steps: { search: { output: { hits: { total: 3 } } } },
      })
    ).toBe('3');
  });

  it('writes a const key that is not a plain identifier as a bracket path Liquid can resolve', () => {
    const dotted = {
      ...definition,
      consts: { 'host.name': 'web-1' },
    } as unknown as WorkflowYaml;
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition: dotted,
      currentStepName: 'second',
      connectors: [],
    });
    const constsParent = catalog.groups
      .find((g) => g.id === 'context')
      ?.items.find((i) => i.path === 'consts');
    const [hostName] = constsParent?.children ?? [];

    expect(hostName?.path).toBe('consts["host.name"]');
    expect(
      liquid.parseAndRenderSync(`{{ ${hostName?.path} }}`, {
        consts: { 'host.name': 'web-1' },
      })
    ).toBe('web-1');
  });

  describe('an output that contains itself', () => {
    // Shaped like the Elasticsearch error cause: it holds itself directly and inside lists.
    const errorCause: z.ZodObject = z.object({
      type: z.string(),
      get caused_by(): z.ZodType {
        return z.optional(z.lazy((): z.ZodType => errorCause));
      },
      get root_cause(): z.ZodType {
        return z.optional(z.array(z.lazy((): z.ZodType => errorCause)));
      },
    });
    const searchStep = {
      type: 'mock.search',
      outputSchema: z.object({
        total: z.number(),
        failures: z.array(z.object({ shard: z.number(), reason: errorCause })),
      }),
    } as unknown as ConnectorContractUnion;
    const workflow = {
      name: 'Demo',
      triggers: [{ type: 'manual' }],
      steps: [
        { name: 'search', type: 'mock.search', with: {} },
        { name: 'next', type: 'console', with: { message: 'x' } },
      ],
    } as unknown as WorkflowYaml;
    const flatten = (items: readonly DataReferenceItem[]): DataReferenceItem[] =>
      items.flatMap((item) => [item, ...flatten(item.children ?? [])]);

    it('builds the catalog, and lists what is in the output', () => {
      const catalog = buildDataReferenceCatalog({
        registry: emptyRegistry,
        definition: workflow,
        currentStepName: 'next',
        connectors: [searchStep],
      });
      const paths = flatten(catalog.groups.find((g) => g.id === 'steps')?.items ?? []).map(
        (item) => item.path
      );

      expect(paths).toEqual(
        expect.arrayContaining([
          'steps.search.output.total',
          'steps.search.output.failures',
          'steps.search.output.failures[0].shard',
          'steps.search.output.failures[0].reason.type',
        ])
      );
    });

    it('stops at the point where the output starts to repeat itself', () => {
      const catalog = buildDataReferenceCatalog({
        registry: emptyRegistry,
        definition: workflow,
        currentStepName: 'next',
        connectors: [searchStep],
      });
      const depths = flatten(catalog.groups.find((g) => g.id === 'steps')?.items ?? []).map(
        (item) => item.path.split(/[.[]/).length
      );

      expect(Math.max(...depths)).toBeLessThan(16);
    });
  });

  describe('array outputs', () => {
    const searchStep = {
      type: 'mock.search',
      outputSchema: z.object({
        total: z.number(),
        items: z.array(z.object({ id: z.string(), tags: z.array(z.string()) })),
      }),
    } as unknown as ConnectorContractUnion;
    const steps = {
      name: 'Demo',
      triggers: [{ type: 'manual' }],
      steps: [
        { name: 'search', type: 'mock.search', with: {} },
        { name: 'next', type: 'console', with: { message: 'x' } },
      ],
    } as unknown as WorkflowYaml;
    const outputChildren = (): readonly DataReferenceItem[] => {
      const catalog = buildDataReferenceCatalog({
        registry: emptyRegistry,
        definition: steps,
        currentStepName: 'next',
        connectors: [searchStep],
      });
      const entity = catalog.groups.find((g) => g.id === 'steps')?.items[0];
      return entity?.children ?? [];
    };
    const find = (
      items: readonly DataReferenceItem[],
      path: string
    ): DataReferenceItem | undefined =>
      items
        .flatMap((item) => [item, ...(item.children ? [...item.children] : [])])
        .find((item) => item.path === path);

    it('offers an array of objects as one insertable value, not as the element fields', () => {
      const items = find(outputChildren(), 'steps.search.output.items');

      expect(items).toMatchObject({ typeLabel: 'array' });
      expect(isDataReferenceInsertable(items!)).toBe(true);
      expect(find(outputChildren(), 'steps.search.output.items.id')).toBeUndefined();
    });

    it('lists the element fields under the first element', () => {
      const items = find(outputChildren(), 'steps.search.output.items');
      const paths = items?.children?.flatMap((child) => [
        child.path,
        ...(child.children ?? []).map((c) => c.path),
      ]);

      expect(paths).toEqual(
        expect.arrayContaining([
          'steps.search.output.items[0].id',
          'steps.search.output.items[0].tags',
        ])
      );
    });
  });

  it('lists the event fields a registered trigger declares', () => {
    const registered = {
      ...definition,
      triggers: [{ type: 'cases.updated' }],
    } as unknown as WorkflowYaml;
    const registry: WorkflowContextRegistry = {
      ...emptyRegistry,
      getTriggerDefinition: (type) =>
        type === 'cases.updated'
          ? ({ eventSchema: z.object({ caseId: z.string() }) } as unknown as ReturnType<
              WorkflowContextRegistry['getTriggerDefinition']
            >)
          : undefined,
    };
    const catalog = buildDataReferenceCatalog({
      registry,
      definition: registered,
      currentStepName: 'second',
      connectors: [],
    });
    const paths = catalog.groups.find((g) => g.id === 'triggers')?.items.map((i) => i.path);

    expect(paths).toContain('event.caseId');
    expect(paths).toContain('event.spaceId');
  });

  it('skips the trigger entity row when there is only one trigger', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'second',
      connectors: [],
    });
    const triggers = catalog.groups.find((g) => g.id === 'triggers');
    expect(triggers?.title).toBe('Trigger event');
    expect(triggers?.items.every((i) => !isDataReferenceEntity(i))).toBe(true);
    expect(triggers?.items.some((i) => i.path.startsWith('event'))).toBe(true);
  });

  it('uses entity rows per trigger when multiple are configured', () => {
    const multi = {
      ...definition,
      triggers: [{ type: 'manual' }, { type: 'alert' }],
    } as unknown as WorkflowYaml;
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition: multi,
      currentStepName: 'second',
      connectors: [],
    });
    const triggers = catalog.groups.find((g) => g.id === 'triggers');
    expect(triggers?.title).toBe('Triggers');
    expect(triggers?.description).toMatch(/Each trigger exposes different fields/);
    expect(triggers?.items).toHaveLength(2);
    expect(triggers?.items.every(isDataReferenceEntity)).toBe(true);
    expect(triggers?.items.map((i) => i.label)).toEqual(['Manual', 'Alert']);
    // Trigger blurbs belong in the group (i) tooltip — not on each row.
    expect(triggers?.items.every((i) => i.subtitle === undefined)).toBe(true);
  });

  it('shows a step action-type subtitle only when it differs from the step name', () => {
    const mixed = {
      ...definition,
      steps: [
        { name: 'if_step', type: 'if' },
        { name: 'SendHashtoVT', type: '.virustotal' },
        { name: 'after', type: 'console', with: { message: 'y' } },
      ],
    } as unknown as WorkflowYaml;
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition: mixed,
      currentStepName: 'after',
      connectors: [
        {
          type: '.virustotal',
          hasConnectorId: false,
          paramsSchema: {},
          outputSchema: {},
          summary: 'Scan File Hash',
          displayName: 'Scan File Hash',
        } as never,
      ],
    });
    const steps = catalog.groups.find((g) => g.id === 'steps')?.items ?? [];
    const ifStep = steps.find((i) => i.label === 'if_step');
    const hashStep = steps.find((i) => i.label === 'SendHashtoVT');
    expect(ifStep?.subtitle).toBeUndefined();
    expect(hashStep?.subtitle).toBe('Scan File Hash');
  });

  it('formats Liquid tokens with single spaces', () => {
    expect(formatDataReferenceToken('steps.a.output')).toBe('{{ steps.a.output }}');
    expect(referencePathOfToken(formatDataReferenceToken('steps.a.output'))).toBe('steps.a.output');
    expect(referencePathOfToken('plain text')).toBeUndefined();
    expect(referencePathOfToken('{{ }}')).toBeUndefined();
  });

  it('flattens leaves for search across groups including undrilled entities', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'second',
      connectors: [],
    });
    const leaves = flattenDataReferenceLeaves(catalog);
    expect(leaves.some((l) => l.path === 'consts.region')).toBe(true);
    expect(leaves.some((l) => l.path === 'steps.first.output')).toBe(true);
    expect(leaves.every((l) => l.originLabel)).toBe(true);
    expect(leaves.every(isDataReferenceInsertable)).toBe(true);
  });
});

describe('buildDataReferenceCatalog step context', () => {
  const registry: WorkflowContextRegistry = {
    getStepOutput: () => undefined,
    getConnector: () => undefined,
    getTriggerDefinition: () => undefined,
  };
  const consoleStep = (name: string) => ({ name, type: 'console', with: { message: 'x' } });
  const definition = {
    version: '1',
    name: 'Case workflow',
    enabled: true,
    triggers: [{ type: 'alert' }],
    steps: [
      consoleStep('before'),
      { name: 'set', type: 'data.set', with: { count: 1, label: 'x' } },
      {
        name: 'loop',
        type: 'foreach',
        foreach: '{{event.alerts | json}}',
        steps: [consoleStep('inner')],
      },
      consoleStep('after'),
    ],
  } as unknown as WorkflowYaml;
  const graph = WorkflowGraph.fromWorkflowDefinition(definition);

  const catalogFor = (stepName: string) =>
    buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: stepName,
      connectors: [],
      stepScope: getStepScope({ registry, definition, graph, stepName }),
    });
  const stepContextOf = (stepName: string) =>
    catalogFor(stepName).groups.find((group) => group.id === 'stepContext');
  const flattenAll = (items: readonly DataReferenceItem[]): DataReferenceItem[] =>
    items.flatMap((item) => [item, ...flattenAll(item.children ?? [])]);
  const find = (items: readonly DataReferenceItem[], path: string): DataReferenceItem | undefined =>
    flattenAll(items).find((item) => item.path === path);

  it('has no Step context group without a scope', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'inner',
      connectors: [],
    });
    expect(catalog.groups.map((group) => group.id)).toEqual(['triggers', 'steps', 'context']);
  });

  it('hides the group for a step outside any scope', () => {
    expect(stepContextOf('before')).toBeUndefined();
    expect(
      buildDataReferenceCatalog({
        registry: emptyRegistry,
        definition,
        currentStepName: 'before',
        connectors: [],
        stepScope: {},
      }).groups.map((group) => group.id)
    ).toEqual(['triggers', 'steps', 'context']);
  });

  it('puts the group first for a step inside a foreach', () => {
    expect(catalogFor('inner').groups.map((group) => group.id)).toEqual([
      'stepContext',
      'triggers',
      'steps',
      'context',
    ]);
    expect(stepContextOf('inner')?.title).toBe('Step context');
  });

  it("lists the alert's own fields under foreach.item (the case workflow's foreach.item._id)", () => {
    const items = stepContextOf('inner')?.items ?? [];
    const item = find(items, 'foreach.item');
    expect(item).toMatchObject({ typeLabel: 'object', drillable: true });
    expect(find(items, 'foreach.item._id')).toMatchObject({
      typeLabel: 'string',
      originLabel: 'Step context',
    });
    expect(isDataReferenceInsertable(find(items, 'foreach.item._id')!)).toBe(true);
  });

  it('keeps the rest of the loop scope flat', () => {
    const foreach = find(stepContextOf('inner')?.items ?? [], 'foreach');
    expect(foreach?.children?.map((child) => child.path).sort()).toEqual([
      'foreach.index',
      'foreach.item',
      'foreach.items',
      'foreach.total',
    ]);
    const index = foreach?.children?.find((child) => child.path === 'foreach.index');
    expect(index?.children).toBeUndefined();
  });

  it('lists variables set before the step, and only then', () => {
    expect(stepContextOf('before')).toBeUndefined();
    const items = stepContextOf('after')?.items ?? [];
    expect(
      find(items, 'variables')?.children?.map((child) => [child.path, child.typeLabel])
    ).toEqual([
      ['variables.count', 'number'],
      ['variables.label', 'string'],
    ]);
  });

  it('leaves an item without a known object shape as a single row', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'inner',
      connectors: [],
      stepScope: { schemas: { item: z.string() } },
    });
    const item = catalog.groups[0].items[0];
    expect(item).toMatchObject({ path: 'item', typeLabel: 'string', drillable: false });
    expect(item.children).toBeUndefined();
  });
});

describe('buildDataReferenceCatalog keys that contain a dot', () => {
  const definition = {
    version: '1',
    name: 'Dotted keys',
    enabled: true,
    triggers: [{ type: 'manual' }],
    inputs: [{ name: 'host.name', type: 'string' }],
    steps: [
      { name: 'set', type: 'data.set', with: { 'a.b': 1 } },
      { name: 'after', type: 'console', with: { message: 'x' } },
    ],
  } as unknown as WorkflowYaml;
  const graph = WorkflowGraph.fromWorkflowDefinition(definition);
  const catalog = buildDataReferenceCatalog({
    registry: emptyRegistry,
    definition,
    currentStepName: 'after',
    connectors: [],
    stepScope: getStepScope({ registry: emptyRegistry, definition, graph, stepName: 'after' }),
  });
  const paths = catalog.groups
    .flatMap((group) => group.items)
    .flatMap(function flatten(item: DataReferenceItem): DataReferenceItem[] {
      return [item, ...(item.children ?? []).flatMap(flatten)];
    })
    .map((item) => item.path);

  it('writes an input as one key, not as nested ones', () => {
    expect(paths).toContain('inputs["host.name"]');
    expect(paths).not.toContain('inputs.host.name');
    expect(paths).toContain('event.inputs["host.name"]');
    expect(paths).not.toContain('event.inputs.host.name');
    expect(
      liquid.parseAndRenderSync('{{ inputs["host.name"] }}', { inputs: { 'host.name': 'web-1' } })
    ).toBe('web-1');
  });

  it('writes a variable as one key, not as nested ones', () => {
    expect(paths).toContain('variables["a.b"]');
    expect(paths).not.toContain('variables.a.b');
    expect(liquid.parseAndRenderSync('{{ variables["a.b"] }}', { variables: { 'a.b': 1 } })).toBe(
      '1'
    );
  });
});

describe('buildDataReferenceCatalog form trigger', () => {
  const formTrigger = {
    type: 'form',
    id: 'default',
    title: 'Report an incident',
    inputs: {
      properties: { summary: { type: 'string' }, severity: { type: 'number' } },
      required: ['summary'],
    },
  };
  const catalogFor = (triggers: unknown[]) => {
    const definition = {
      version: '1',
      name: 'Form workflow',
      enabled: true,
      triggers,
      steps: [{ name: 'log', type: 'console', with: { message: 'x' } }],
    } as unknown as WorkflowYaml;
    return buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition,
      currentStepName: 'log',
      connectors: [],
    });
  };
  const pathsOf = (catalog: ReturnType<typeof buildDataReferenceCatalog>): string[] =>
    catalog.groups
      .flatMap((group) => group.items)
      .flatMap(function flatten(item: DataReferenceItem): DataReferenceItem[] {
        return [item, ...(item.children ?? []).flatMap(flatten)];
      })
      .map((item) => item.path);

  it('offers the submitted fields under form.inputs, apart from inputs', () => {
    const paths = pathsOf(catalogFor([formTrigger]));

    expect(paths).toEqual(expect.arrayContaining(['form.inputs.summary', 'form.inputs.severity']));
    expect(paths).not.toContain('inputs.summary');
    expect(
      liquid.parseAndRenderSync('{{ form.inputs.summary }}', {
        form: { inputs: { summary: 'db down' } },
      })
    ).toBe('db down');
  });

  it('offers them under the form trigger when there are several triggers', () => {
    const catalog = catalogFor([{ type: 'manual' }, formTrigger]);
    const form = catalog.groups
      .find((group) => group.id === 'triggers')
      ?.items.find((item) => item.label === 'Form');

    expect(
      pathsOf({ ...catalog, groups: catalog.groups.filter((g) => g.id === 'triggers') })
    ).toContain('form.inputs.summary');
    expect(form?.isEntity).toBe(true);
  });

  it('offers no form rows for a workflow without a form trigger', () => {
    expect(pathsOf(catalogFor([{ type: 'manual' }])).some((path) => path.startsWith('form'))).toBe(
      false
    );
  });
});

describe('buildDataReferenceCatalog from the resolver the YAML editor uses', () => {
  const registry: WorkflowContextRegistry = {
    getStepOutput: (type) =>
      type === 'mock.ext'
        ? ({ outputSchema: z.object({ answer: z.string() }) } as unknown as ReturnType<
            WorkflowContextRegistry['getStepOutput']
          >)
        : undefined,
    getConnector: () => undefined,
    getTriggerDefinition: () => undefined,
  };
  const definition = {
    version: '1',
    name: 'Resolver workflow',
    enabled: true,
    triggers: [{ type: 'manual' }],
    inputs: [{ name: 'request', type: 'string' }],
    steps: [
      { name: 'ext', type: 'mock.ext', with: {} },
      {
        name: 'loop',
        type: 'foreach',
        foreach: '{{ steps.ext.output.answer }}',
        steps: [{ name: 'inner', type: 'console', with: { message: 'x' } }],
      },
      { name: 'after', type: 'console', with: { message: 'y' } },
    ],
  } as unknown as WorkflowYaml;
  const graph = WorkflowGraph.fromWorkflowDefinition(definition);

  const flattenAll = (items: readonly DataReferenceItem[]): DataReferenceItem[] =>
    items.flatMap((item) => [item, ...flattenAll(item.children ?? [])]);
  const stepsOf = (catalog: ReturnType<typeof buildDataReferenceCatalog>) =>
    catalog.groups.find((group) => group.id === 'steps')?.items ?? [];

  const catalogForStep = (stepName: string) =>
    buildDataReferenceCatalog({
      registry,
      definition,
      currentStepName: stepName,
      connectors: [],
      stepScope: getStepScope({ registry, definition, graph, stepName }),
    });

  it('offers the state of a foreach step, never an output validation would reject', () => {
    const loop = stepsOf(catalogForStep('after')).find((item) => item.label === 'loop');
    const paths = flattenAll(loop ? [loop] : []).map((item) => item.path);

    expect(paths).toEqual(expect.arrayContaining(['steps.loop.items', 'steps.loop.total']));
    expect(paths).not.toContain('steps.loop.output');
  });

  it('offers the fields of an output a step type declares through the registry', () => {
    const ext = stepsOf(catalogForStep('loop')).find((item) => item.label === 'ext');

    expect(flattenAll(ext ? [ext] : []).map((item) => item.path)).toContain(
      'steps.ext.output.answer'
    );
  });

  it('still lists the steps that come before, in document order, with their step type', () => {
    const items = stepsOf(catalogForStep('after'));

    expect(items.map((item) => item.label)).toEqual(['ext', 'loop', 'inner']);
    expect(items[0]).toMatchObject({ iconStepType: 'mock.ext', stepName: 'ext' });
  });

  it('offers no step the resolver does not know, such as an arm that cannot run before', () => {
    const branching = {
      ...definition,
      steps: [
        {
          name: 'gate',
          type: 'if',
          condition: 'true',
          steps: [{ name: 'then_step', type: 'console', with: { message: 'a' } }],
          else: [{ name: 'else_step', type: 'console', with: { message: 'b' } }],
        },
      ],
    } as unknown as WorkflowYaml;
    const branchingGraph = WorkflowGraph.fromWorkflowDefinition(branching);
    const catalog = buildDataReferenceCatalog({
      registry,
      definition: branching,
      currentStepName: 'else_step',
      connectors: [],
      stepScope: getStepScope({
        registry,
        definition: branching,
        graph: branchingGraph,
        stepName: 'else_step',
      }),
    });

    expect(stepsOf(catalog).map((item) => item.label)).toEqual(['gate']);
  });

  it('lists every step for the outputs, once the run is over', () => {
    const catalog = buildDataReferenceCatalog({
      registry,
      definition,
      currentStepName: '',
      connectors: [],
      stepsScope: 'allSteps',
      stepScope: getWorkflowEndScope({ registry, definition, graph }),
    });
    const loop = stepsOf(catalog).find((item) => item.label === 'loop');

    expect(stepsOf(catalog).map((item) => item.label)).toEqual(['ext', 'loop', 'inner', 'after']);
    expect(flattenAll(loop ? [loop] : []).map((item) => item.path)).not.toContain(
      'steps.loop.output'
    );
  });

  it('offers the workflow inputs under inputs', () => {
    const context = catalogForStep('after').groups.find((group) => group.id === 'context');
    const inputs = context?.items.find((item) => item.path === 'inputs');

    expect(inputs).toBeDefined();
    expect(flattenAll(inputs ? [inputs] : []).map((item) => item.path)).toContain('inputs.request');
  });

  it('offers no inputs row for a workflow without inputs', () => {
    const noInputs = { ...definition, inputs: undefined } as unknown as WorkflowYaml;
    const catalog = buildDataReferenceCatalog({
      registry,
      definition: noInputs,
      currentStepName: 'after',
      connectors: [],
      stepScope: getStepScope({
        registry,
        definition: noInputs,
        graph: WorkflowGraph.fromWorkflowDefinition(noInputs),
        stepName: 'after',
      }),
    });

    expect(
      catalog.groups.find((group) => group.id === 'context')?.items.map((item) => item.path)
    ).not.toContain('inputs');
  });

  it('writes a key that is not a plain identifier as a bracket path Liquid can resolve', () => {
    const alertDefinition = {
      ...definition,
      triggers: [{ type: 'alert' }],
    } as unknown as WorkflowYaml;
    const catalog = buildDataReferenceCatalog({
      registry,
      definition: alertDefinition,
      currentStepName: 'after',
      connectors: [],
    });
    const triggers = catalog.groups.find((group) => group.id === 'triggers');
    const paths = flattenAll(triggers?.items ?? []).map((item) => item.path);

    expect(paths).toContain('event.alerts[0]["@timestamp"]');
    expect(paths).not.toContain('event.alerts[0].@timestamp');
    expect(
      liquid.parseAndRenderSync('{{ event.alerts[0]["@timestamp"] }}', {
        event: { alerts: [{ '@timestamp': 'now' }] },
      })
    ).toBe('now');
  });
});

describe('overlayValueSample', () => {
  const originLabel = 'Step · first';
  const leaf = (path: string, typeLabel = 'string'): DataReferenceItem => ({
    path,
    label: path.slice(path.lastIndexOf('.') + 1),
    typeLabel,
    drillable: false,
    originLabel,
  });
  const entity = (children: readonly DataReferenceItem[]): DataReferenceItem => ({
    path: 'steps.first.output',
    label: 'first',
    typeLabel: 'object',
    drillable: true,
    isEntity: true,
    stepName: 'first',
    originLabel,
    children,
  });

  it('records the step name on step entities', () => {
    const catalog = buildDataReferenceCatalog({
      registry: emptyRegistry,
      definition: {
        name: 'Demo',
        triggers: [{ type: 'manual' }],
        steps: [
          { name: 'first', type: 'console', with: { message: 'hi' } },
          { name: 'second', type: 'console', with: { message: 'yo' } },
        ],
      } as unknown as WorkflowYaml,
      currentStepName: 'second',
      connectors: [],
    });
    const stepItems = catalog.groups.find((group) => group.id === 'steps')?.items ?? [];
    expect(stepItems.map((item) => item.stepName)).toEqual(['first']);
  });

  it('returns the item untouched when there is no sample', () => {
    const item = entity([leaf('steps.first.output.status')]);
    expect(overlayValueSample(item, undefined)).toBe(item);
  });

  it('shows the sample value on the matching schema row', () => {
    const result = overlayValueSample(entity([leaf('steps.first.output.status')]), {
      status: 'ok',
    });
    expect(result.children).toEqual([
      expect.objectContaining({ path: 'steps.first.output.status', subtitle: 'ok' }),
    ]);
  });

  it('appends sample keys the schema does not know, recursively', () => {
    const result = overlayValueSample(entity([leaf('steps.first.output.status')]), {
      status: 'ok',
      extra: { count: 3, flag: false, nothing: null },
    });
    const extra = result.children?.find((child) => child.path === 'steps.first.output.extra');
    expect(extra).toEqual(expect.objectContaining({ typeLabel: 'object', drillable: true }));
    expect(extra?.children?.map((child) => [child.path, child.subtitle, child.typeLabel])).toEqual([
      ['steps.first.output.extra.count', '3', 'number'],
      ['steps.first.output.extra.flag', 'false', 'boolean'],
      ['steps.first.output.extra.nothing', 'null', 'null'],
    ]);
  });

  it('places the sample under the opaque output leaf of a schema-less step', () => {
    const opaque = entity([leaf('steps.first.output', 'object')]);
    const result = overlayValueSample(opaque, { a: 1 });
    expect(result.children).toHaveLength(1);
    expect(result.children?.[0].path).toBe('steps.first.output');
    expect(result.children?.[0].children?.map((child) => [child.path, child.subtitle])).toEqual([
      ['steps.first.output.a', '1'],
    ]);
  });

  it('shows a primitive output on the opaque leaf, never on the entity', () => {
    const opaque = entity([leaf('steps.first.output', 'object')]);
    const result = overlayValueSample(opaque, 'done');
    expect(result.subtitle).toBeUndefined();
    expect(result.children?.[0].subtitle).toBe('done');
  });

  it('writes a sample key that is not a plain identifier as a bracket path', () => {
    const result = overlayValueSample(entity([leaf('steps.first.output.status')]), {
      'host.name': 'a',
      ok: 1,
    });
    const paths = result.children?.map((child) => child.path);

    expect(paths).toContain('steps.first.output["host.name"]');
    expect(paths).toContain('steps.first.output.ok');
  });

  it('caps how many keys of a large sample object become rows', () => {
    const huge = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`k${i}`, i]));
    const result = overlayValueSample(entity([leaf('steps.first.output.status')]), huge);

    // The schema's own row plus the first 50 sample keys.
    expect(result.children).toHaveLength(51);
  });

  it('stops turning a deeply nested sample into rows', () => {
    let nested: Record<string, unknown> = { end: true };
    for (let i = 0; i < 12; i++) nested = { a: nested };
    const result = overlayValueSample(entity([leaf('steps.first.output.status')]), nested);

    const depthOf = (item: DataReferenceItem): number =>
      1 + Math.max(0, ...(item.children ?? []).map(depthOf));
    expect(depthOf(result)).toBeLessThanOrEqual(8);
  });

  it('caps array samples at 10 elements', () => {
    const result = overlayValueSample(entity([]), {
      items: Array.from({ length: 15 }, (_, i) => i),
    });
    const items = result.children?.find((child) => child.path === 'steps.first.output.items');
    expect(items?.children).toHaveLength(10);
    expect(items?.children?.[0]).toEqual(
      expect.objectContaining({ path: 'steps.first.output.items[0]', label: '[0]', subtitle: '0' })
    );
  });
});

describe('overlayValueSample lists', () => {
  it('keeps a sampled list insertable as a whole while listing its elements', () => {
    const entity: DataReferenceItem = {
      path: 'steps.first.output',
      label: 'first',
      typeLabel: 'object',
      drillable: true,
      isEntity: true,
      originLabel: 'Step · first',
      children: [],
    };
    const result = overlayValueSample(entity, { items: [1, 2] });
    const items = result.children?.find((child) => child.path === 'steps.first.output.items');

    expect(items?.children).toHaveLength(2);
    expect(isDataReferenceInsertable(items!)).toBe(true);
  });
});

describe('toReferenceIconType', () => {
  it('maps typed lists, integers and nullable unions to icon types', () => {
    expect(toReferenceIconType('string[]')).toBe('array');
    expect(toReferenceIconType('integer')).toBe('number');
    expect(toReferenceIconType('string | null')).toBe('string');
    expect(toReferenceIconType('string | number')).toBe('unknown');
    expect(toReferenceIconType('boolean')).toBe('boolean');
  });
});
