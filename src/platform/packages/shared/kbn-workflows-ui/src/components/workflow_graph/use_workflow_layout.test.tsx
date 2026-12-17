/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import React from 'react';
import type { WorkflowStepExecutionDto, WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus, transformWorkflowToGraph } from '@kbn/workflows';
import { useWorkflowLayout } from './use_workflow_layout';
import * as layoutPipeline from './workflow_layout_pipeline';
import { type WorkflowsUiServices, WorkflowsUiServicesProvider } from '../../context';

const minimal = (overrides: Partial<WorkflowYaml> = {}): WorkflowYaml =>
  ({
    name: 'wf',
    enabled: true,
    triggers: [{ type: 'manual', enabled: true }],
    steps: [],
    ...overrides,
  }) as unknown as WorkflowYaml;

/** Minimal step-execution factory — only the fields the layout hook reads. */
const stepExec = (
  stepId: string,
  status: ExecutionStatus,
  branchScope?: { gate: string; scopeId: string },
  state?: Record<string, unknown>
): WorkflowStepExecutionDto =>
  ({
    id: stepId,
    stepId,
    status,
    state,
    scopeStack: branchScope
      ? [
          {
            stepId: branchScope.gate,
            nestedScopes: [
              { nodeId: branchScope.gate, nodeType: 'if', scopeId: branchScope.scopeId },
            ],
          },
        ]
      : [],
  }) satisfies Partial<WorkflowStepExecutionDto> as WorkflowStepExecutionDto;

const traversedOf = (edge: { data?: unknown } | undefined): boolean | undefined =>
  (edge?.data as Record<string, unknown> | undefined)?.traversed as boolean | undefined;

const continuedOf = (edge: { data?: unknown } | undefined): boolean | undefined =>
  (edge?.data as Record<string, unknown> | undefined)?.continued as boolean | undefined;

const labelOf = (edge: { data?: unknown } | undefined): string | undefined =>
  (edge?.data as Record<string, unknown> | undefined)?.label as string | undefined;

describe('useWorkflowLayout', () => {
  it.each(['TB', 'LR'] as const)(
    'lays out nested calls in %s with scoped status and parent flow and fallback handles',
    (direction) => {
      const wait = { type: 'wait', with: { duration: '1s' } } as const;
      const execute = { type: 'workflow.execute', with: { 'workflow-id': 'child' } } as const;
      const workflow = minimal({
        steps: [
          {
            ...execute,
            name: 'call',
            'on-failure': { fallback: [{ ...wait, name: 'recover' }] },
          },
          { ...wait, name: 'duplicate' },
        ],
      });
      const child = minimal({
        steps: [
          { ...wait, name: 'duplicate' },
          { ...execute, name: 'nested' },
        ],
      });
      const grandchild = minimal({ steps: [{ ...wait, name: 'duplicate' }] });
      const transformed = transformWorkflowToGraph(workflow, undefined, {
        getWorkflowCallPreview: (id) => {
          if (id === 'call') {
            return {
              state: 'ready',
              definition: child,
              stepExecutions: [stepExec('duplicate', ExecutionStatus.FAILED)],
            };
          }
          if (id === 'call/nested') return { state: 'ready', definition: grandchild };
        },
      });
      const { result } = renderHook(() =>
        useWorkflowLayout({
          workflow,
          transformed,
          direction,
          stepExecutions: [
            stepExec('call', ExecutionStatus.COMPLETED),
            stepExec('duplicate', ExecutionStatus.COMPLETED),
          ],
        })
      );
      expect(result.current.layoutError).toBeUndefined();
      const byId = new Map(result.current.nodes.map((node) => [node.id, node]));
      expect(byId.get('call')).toMatchObject({
        type: 'step',
        data: { stepExecution: { status: ExecutionStatus.COMPLETED } },
      });
      expect(byId.get('call/duplicate')).toMatchObject({
        parentId: 'call',
        selectable: false,
        data: { stepExecution: { status: ExecutionStatus.FAILED } },
      });
      expect(byId.get('call/nested/duplicate')).toMatchObject({ parentId: 'call/nested' });
      expect(byId.get('call/nested/duplicate')?.data.stepExecution).toBeUndefined();
      expect(byId.get('duplicate')?.data.stepExecution).toMatchObject({
        status: ExecutionStatus.COMPLETED,
      });
      expect(Object.keys(transformed.nodeRefs)).toEqual(['manual', 'call', 'recover', 'duplicate']);
      expect(result.current.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'call', target: 'duplicate', sourceHandle: 'step' }),
          expect.objectContaining({ source: 'call', target: 'recover', sourceHandle: 'fallback' }),
          expect.objectContaining({ source: 'call/duplicate', target: 'call/nested' }),
        ])
      );
    }
  );

  describe('isMerge / hideEndMarker edge tagging', () => {
    it('tags ALL fan-in edges isMerge for a then-only if (bypass on else lane)', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [{ name: 'then_step', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      // With join-node routing: both branch leaves target the virtual join node.
      const fanInEdges = result.current.edges.filter((e) => e.target === 'gate-join');
      // Both the then-leaf edge and the bypass-lane edge must carry isMerge.
      expect(fanInEdges).toHaveLength(2);
      expect(fanInEdges.every((e) => (e.data as Record<string, unknown>)?.isMerge === true)).toBe(
        true
      );
      // Only the fork → bypass edge suppresses the arrowhead.
      const forkToBypass = result.current.edges.find(
        (e) => e.source === 'gate' && e.target !== 'then-step' && e.target !== 'gate-join'
      );
      expect((forkToBypass?.data as Record<string, unknown>)?.hideEndMarker).toBe(true);
    });

    it('tags ALL fan-in edges isMerge for a switch with no default (bypass on default lane)', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'sw',
            type: 'switch',
            expression: 'x',
            cases: [{ match: 'a', steps: [{ name: 'on_a', type: 'http' }] }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      // With join-node routing: both branch leaves target the virtual join node.
      const fanInEdges = result.current.edges.filter((e) => e.target === 'sw-join');
      expect(fanInEdges).toHaveLength(2);
      expect(fanInEdges.every((e) => (e.data as Record<string, unknown>)?.isMerge === true)).toBe(
        true
      );
    });

    it('tags fan-in edges isMerge when both if branches are populated (no bypass lane)', () => {
      // Both branches are real steps — no bypass lane — so previously isMerge
      // was NOT set and edges fell through to getSmoothStepPath. With equal-depth
      // branches both leaves share a rank, so the midpoint bend was invisible;
      // but with unequal-depth branches (as in the reported repros) the midpoint
      // appeared as a band far above the join node.
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'yes', type: 'http' }],
            else: [{ name: 'no', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      // With join-node routing: both branch leaves target the virtual join node.
      const fanInEdges = result.current.edges.filter((e) => e.target === 'gate-join');
      expect(fanInEdges).toHaveLength(2);
      expect(fanInEdges.every((e) => (e.data as Record<string, unknown>)?.isMerge === true)).toBe(
        true
      );
    });

    it('routes if then/else edges from the matching sourceHandle ports', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'yes', type: 'http' }],
            else: [{ name: 'no', type: 'http' }],
          },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      const thenEdge = result.current.edges.find(
        (e) => (e.data as Record<string, unknown>)?.branchType === 'then'
      );
      const elseEdge = result.current.edges.find(
        (e) => (e.data as Record<string, unknown>)?.branchType === 'else'
      );
      expect(thenEdge?.sourceHandle).toBe('then');
      expect(elseEdge?.sourceHandle).toBe('else');
    });

    it('routes on-failure edges from the fallback port and the main path from step', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'fetch',
            type: 'http',
            'on-failure': { fallback: [{ name: 'notify', type: 'console' }] },
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      const failureEdge = result.current.edges.find(
        (e) => (e.data as Record<string, unknown>)?.isFailure === true
      );
      const mainEdge = result.current.edges.find(
        (e) => e.source === 'fetch' && e.target === 'after'
      );
      // 'fallback' is our normalized handle name (ADR-0010); POC used 'error'.
      expect(failureEdge?.sourceHandle).toBe('fallback');
      expect(mainEdge?.sourceHandle).toBe('step');
    });

    it('tags trigger edges isMerge when two triggers join the first step', () => {
      const workflow = minimal({
        triggers: [{ type: 'alert' }, { type: 'manual' }],
        steps: [{ name: 'first', type: 'http' }] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      const triggerEdges = result.current.edges.filter((e) => e.target === 'first');
      expect(triggerEdges).toHaveLength(2);
      expect(triggerEdges.every((e) => (e.data as Record<string, unknown>)?.isMerge === true)).toBe(
        true
      );
    });

    it('does NOT tag a plain sequential edge isMerge', () => {
      const workflow = minimal({
        steps: [
          { name: 'a', type: 'http' },
          { name: 'b', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      const edge = result.current.edges.find((e) => e.source === 'a' && e.target === 'b');
      expect(edge).toBeDefined();
      expect((edge?.data as Record<string, unknown>)?.isMerge).toBeFalsy();
    });

    it('tags isMerge on all six fan-in edges (behavior workflow topology)', () => {
      // Regression: remediate-behavior-windows-script-file has 6 leaves joining
      // into a single `summary` sibling. All were real steps (no bypass lane),
      // so isMerge was false and all six bent at their own smooth-step midpoints,
      // forming a broad horizontal band far above the join node.
      //
      // Topology: route(switch, 5 cases + default) → leaf_a … leaf_e, leaf_default
      //           summary (sibling)
      // 5 cases + 1 default = 6 real paths, no bypass lane → toHaveLength(6).
      const workflow = minimal({
        steps: [
          {
            name: 'route',
            type: 'switch',
            expression: 'x',
            cases: [
              { match: 'a', steps: [{ name: 'leaf_a', type: 'http' }] },
              { match: 'b', steps: [{ name: 'leaf_b', type: 'http' }] },
              { match: 'c', steps: [{ name: 'leaf_c', type: 'http' }] },
              { match: 'd', steps: [{ name: 'leaf_d', type: 'http' }] },
              { match: 'e', steps: [{ name: 'leaf_e', type: 'http' }] },
            ],
            default: [{ name: 'leaf_default', type: 'http' }],
          },
          { name: 'summary', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      // With join-node routing: all six leaves target the virtual join node.
      const fanInEdges = result.current.edges.filter((e) => e.target === 'route-join');
      expect(fanInEdges).toHaveLength(6);
      expect(fanInEdges.every((e) => (e.data as Record<string, unknown>)?.isMerge === true)).toBe(
        true
      );
    });

    it('tags isMerge on fan-in edges inside a foreach body', () => {
      // Pins the disjoint-union argument: inner edges (foreachGroups[].innerEdges)
      // are included in incomingByTarget, so a fan-in inside a foreach body is
      // also tagged — and the fix does not cross the container boundary.
      const workflow = minimal({
        steps: [
          {
            name: 'loop',
            type: 'foreach',
            foreach: 'items',
            steps: [
              {
                name: 'inner_gate',
                type: 'if',
                condition: 'y',
                steps: [{ name: 'inner_yes', type: 'http' }],
                else: [{ name: 'inner_no', type: 'http' }],
              },
              { name: 'inner_after', type: 'http' },
            ],
          },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow }));
      // With join-node routing: both branch leaves target the virtual join node.
      const fanInEdges = result.current.edges.filter((e) => e.target === 'inner-gate-join');
      expect(fanInEdges).toHaveLength(2);
      expect(fanInEdges.every((e) => (e.data as Record<string, unknown>)?.isMerge === true)).toBe(
        true
      );
      // Outer loop→loop-sibling edges must NOT be tagged (only one predecessor).
      const outerEdges = result.current.edges.filter((e) => e.target === 'loop');
      expect(outerEdges.every((e) => !(e.data as Record<string, unknown>)?.isMerge)).toBe(true);
    });
  });

  it('includes foreach inner nodes and edges', () => {
    const workflow = minimal({
      steps: [
        {
          name: 'loop',
          type: 'foreach',
          foreach: 'items',
          steps: [
            { name: 'inner_a', type: 'http' },
            { name: 'inner_b', type: 'http' },
          ],
        },
      ] as unknown as WorkflowYaml['steps'],
    });

    const { result } = renderHook(() => useWorkflowLayout({ workflow }));

    const nodeIds = result.current.nodes.map((n) => n.id);
    expect(nodeIds).toEqual(expect.arrayContaining(['loop', 'inner-a', 'inner-b']));

    const innerA = result.current.nodes.find((n) => n.id === 'inner-a');
    const innerB = result.current.nodes.find((n) => n.id === 'inner-b');
    expect(innerA?.parentId).toBe('loop');
    expect(innerB?.parentId).toBe('loop');

    const edgeIds = result.current.edges.map((e) => e.id);
    expect(edgeIds).toEqual(expect.arrayContaining(['inner-a:inner-b']));
  });

  it('labels trigger nodes with the registered title when it transforms the workflow', () => {
    const workflow = minimal({
      triggers: [{ type: 'slack2.message', enabled: true }] as unknown as WorkflowYaml['triggers'],
    });
    const services = {
      workflowsExtensions: {
        getTriggerDefinition: (id: string) =>
          id === 'slack2.message' ? { title: 'Slack - Message' } : undefined,
      },
      triggersActionsUi: {},
    } as unknown as WorkflowsUiServices;
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <WorkflowsUiServicesProvider services={services}>{children}</WorkflowsUiServicesProvider>
    );
    const { result } = renderHook(() => useWorkflowLayout({ workflow }), { wrapper });

    const trigger = result.current.nodes.find((node) => node.type === 'trigger');
    expect(trigger?.data).toEqual(expect.objectContaining({ label: 'Slack - Message' }));
  });

  describe('branch-aware execution highlighting', () => {
    const findForkEdge = <T extends { source: string; target: string; data?: unknown }>(
      edges: T[],
      gate: string,
      branchType: string
    ): T | undefined =>
      edges.find(
        (e) =>
          e.source === gate &&
          (e.data as Record<string, unknown> | undefined)?.branchType === branchType
      );

    it('highlights the taken branch through the join and greys the empty else lane', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [{ name: 'then_step', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [
        stepExec('gate', ExecutionStatus.COMPLETED),
        stepExec('then_step', ExecutionStatus.COMPLETED, { gate: 'gate', scopeId: 'true' }),
        stepExec('after', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      const thenEdge = findForkEdge(edges, 'gate', 'then');
      const elseEdge = findForkEdge(edges, 'gate', 'else');
      expect(traversedOf(thenEdge)).toBe(true);
      expect(traversedOf(elseEdge)).toBe(false);

      // then-step -> join is green; the empty else lane (bypass -> join) is grey.
      const thenLeafEdge = edges.find((e) => e.source === 'then-step' && e.target === 'gate-join');
      expect(traversedOf(thenLeafEdge)).toBe(true);
      const joinExit = edges.find((e) => e.source === 'gate-join' && e.target === 'after');
      expect(traversedOf(joinExit)).toBe(true);
      const bypassId = elseEdge!.target;
      const bypassLeafEdge = edges.find((e) => e.source === bypassId && e.target === 'gate-join');
      expect(traversedOf(bypassLeafEdge)).toBe(false);
    });

    it('highlights parallel branch entries and the join exit only once the gate completes', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'fan',
            type: 'parallel',
            branches: [
              { name: 'first', steps: [{ name: 'first_step', type: 'http' }] },
              { name: 'second', steps: [{ name: 'second_step', type: 'http' }] },
            ],
          },
          { name: 'after', type: 'http' },
        ],
      });
      const { result, rerender } = renderHook(
        ({ stepExecutions }) => useWorkflowLayout({ workflow, stepExecutions }),
        {
          initialProps: {
            stepExecutions: [
              stepExec('fan', ExecutionStatus.RUNNING),
              stepExec('first_step', ExecutionStatus.COMPLETED),
              stepExec('second_step', ExecutionStatus.RUNNING),
            ],
          },
        }
      );
      const traversal = (source: string, target: string) =>
        traversedOf(result.current.edges.find((e) => e.source === source && e.target === target));

      expect(traversal('fan', 'first-step')).toBe(false);
      expect(traversal('fan', 'second-step')).toBe(false);
      expect(traversal('fan-join', 'after')).toBe(false);

      rerender({
        stepExecutions: [
          stepExec('fan', ExecutionStatus.COMPLETED),
          stepExec('first_step', ExecutionStatus.COMPLETED),
          stepExec('second_step', ExecutionStatus.COMPLETED),
        ],
      });

      expect(traversal('fan', 'first-step')).toBe(true);
      expect(traversal('fan', 'second-step')).toBe(true);
      expect(traversal('fan-join', 'after')).toBe(true);
    });

    it('highlights the empty else lane via elimination when the false path is taken', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [{ name: 'then_step', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      // Only the gate ran (condition false, empty else) — no child scopes exist.
      const stepExecutions = [
        stepExec('gate', ExecutionStatus.COMPLETED),
        stepExec('after', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      const thenEdge = findForkEdge(edges, 'gate', 'then');
      const elseEdge = findForkEdge(edges, 'gate', 'else');
      expect(traversedOf(elseEdge)).toBe(true);
      expect(traversedOf(thenEdge)).toBe(false);

      const bypassId = elseEdge!.target;
      const bypassLeafEdge = edges.find((e) => e.source === bypassId && e.target === 'gate-join');
      expect(traversedOf(bypassLeafEdge)).toBe(true);
      // The un-taken then step and its leaf edge stay grey.
      const thenLeafEdge = edges.find((e) => e.source === 'then-step' && e.target === 'gate-join');
      expect(traversedOf(thenLeafEdge)).toBe(false);
    });

    it('highlights only the executed branch when both branches are populated', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'yes', type: 'http' }],
            else: [{ name: 'no', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [
        stepExec('gate', ExecutionStatus.COMPLETED),
        stepExec('yes', ExecutionStatus.COMPLETED, { gate: 'gate', scopeId: 'true' }),
        stepExec('after', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      expect(traversedOf(findForkEdge(edges, 'gate', 'then'))).toBe(true);
      expect(traversedOf(findForkEdge(edges, 'gate', 'else'))).toBe(false);
      expect(traversedOf(edges.find((e) => e.source === 'yes' && e.target === 'gate-join'))).toBe(
        true
      );
      expect(traversedOf(edges.find((e) => e.source === 'no' && e.target === 'gate-join'))).toBe(
        false
      );
    });

    it('highlights the else branch when the false path is taken (both populated)', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'yes', type: 'http' }],
            else: [{ name: 'no', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [
        stepExec('gate', ExecutionStatus.COMPLETED),
        stepExec('no', ExecutionStatus.COMPLETED, { gate: 'gate', scopeId: 'false' }),
        stepExec('after', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      expect(traversedOf(findForkEdge(edges, 'gate', 'else'))).toBe(true);
      expect(traversedOf(findForkEdge(edges, 'gate', 'then'))).toBe(false);
      expect(traversedOf(edges.find((e) => e.source === 'no' && e.target === 'gate-join'))).toBe(
        true
      );
      expect(traversedOf(edges.find((e) => e.source === 'yes' && e.target === 'gate-join'))).toBe(
        false
      );
    });

    it('highlights the matched switch case and greys the default bypass lane', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'sw',
            type: 'switch',
            expression: 'x',
            cases: [{ match: 'a', steps: [{ name: 'on_a', type: 'http' }] }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [
        stepExec('sw', ExecutionStatus.COMPLETED),
        stepExec('on_a', ExecutionStatus.COMPLETED, { gate: 'sw', scopeId: 'case_a' }),
        stepExec('after', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      const caseEdge = edges.find(
        (e) => e.source === 'sw' && (e.data as Record<string, unknown> | undefined)?.label === 'a'
      );
      const defaultEdge = edges.find(
        (e) =>
          e.source === 'sw' && (e.data as Record<string, unknown> | undefined)?.label === 'default'
      );
      expect(traversedOf(caseEdge)).toBe(true);
      expect(traversedOf(defaultEdge)).toBe(false);
      expect(traversedOf(edges.find((e) => e.source === 'on-a' && e.target === 'sw-join'))).toBe(
        true
      );
      const bypassId = defaultEdge!.target;
      expect(traversedOf(edges.find((e) => e.source === bypassId && e.target === 'sw-join'))).toBe(
        false
      );
    });

    it('highlights the implicit default lane when a switch falls through (no case matched)', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'sw',
            type: 'switch',
            expression: 'x',
            cases: [{ match: 'a', steps: [{ name: 'on_a', type: 'http' }] }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      // Only the switch gate ran — no case scope exists, so the completed switch
      // must have fallen through its (synthesized, empty) default lane.
      const stepExecutions = [
        stepExec('sw', ExecutionStatus.COMPLETED),
        stepExec('after', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      const caseEdge = edges.find(
        (e) => e.source === 'sw' && (e.data as Record<string, unknown> | undefined)?.label === 'a'
      );
      const defaultEdge = edges.find(
        (e) =>
          e.source === 'sw' && (e.data as Record<string, unknown> | undefined)?.label === 'default'
      );
      expect(traversedOf(defaultEdge)).toBe(true);
      expect(traversedOf(caseEdge)).toBe(false);

      const bypassId = defaultEdge!.target;
      expect(traversedOf(edges.find((e) => e.source === bypassId && e.target === 'sw-join'))).toBe(
        true
      );
    });

    it('orders edges so traversed ones paint last (over the shared fork/merge trunk)', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'yes', type: 'http' }],
            else: [{ name: 'no', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [
        stepExec('gate', ExecutionStatus.COMPLETED),
        stepExec('yes', ExecutionStatus.COMPLETED, { gate: 'gate', scopeId: 'true' }),
        stepExec('after', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const flags = result.current.edges.map((e) => Boolean(traversedOf(e)));
      // Both groups are non-empty here, and every traversed edge must come after
      // every non-traversed edge (a single false→true transition, never back).
      expect(flags).toContain(true);
      expect(flags).toContain(false);
      const firstTraversed = flags.indexOf(true);
      expect(flags.slice(firstTraversed).every(Boolean)).toBe(true);
    });

    it('highlights the edge leaving the trigger node once the run has started', () => {
      const workflow = minimal({
        steps: [
          { name: 'first', type: 'http' },
          { name: 'second', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [
        stepExec('first', ExecutionStatus.COMPLETED),
        stepExec('second', ExecutionStatus.COMPLETED),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges, nodes } = result.current;

      const triggerNode = nodes.find((n) => n.type === 'trigger');
      expect(triggerNode).toBeDefined();
      const triggerEdge = edges.find((e) => e.source === triggerNode!.id);
      expect(triggerEdge).toBeDefined();
      expect(traversedOf(triggerEdge)).toBe(true);
    });

    it('does not highlight any branch while the gate is still running', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'then_step', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [stepExec('gate', ExecutionStatus.RUNNING)];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      expect(traversedOf(findForkEdge(edges, 'gate', 'then'))).toBe(false);
      expect(traversedOf(findForkEdge(edges, 'gate', 'else'))).toBe(false);
    });

    it('highlights the taken branch of a failed gate whose child ran', () => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'then_step', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [
        stepExec('gate', ExecutionStatus.FAILED),
        stepExec('then_step', ExecutionStatus.FAILED, { gate: 'gate', scopeId: 'true' }),
      ];
      const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
      const { edges } = result.current;

      expect(traversedOf(findForkEdge(edges, 'gate', 'then'))).toBe(true);
      expect(traversedOf(findForkEdge(edges, 'gate', 'else'))).toBe(false);
      // The join only lights once the engine has completed the gate.
      expect(traversedOf(edges.find((e) => e.source === 'gate-join'))).toBe(false);
    });

    describe('a step behind an `if:` guard', () => {
      // The engine records a guard as its own `if_<step>` execution; a step whose guard was false
      // has no execution of its own, yet execution continues past it.
      const workflow = minimal({
        steps: [
          { name: 'first', type: 'http' },
          { name: 'guarded', type: 'http', if: 'false' },
          { name: 'last', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const edgeAfterGuarded = (
        stepExecutions: WorkflowStepExecutionDto[]
      ): boolean | undefined => {
        const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
        return traversedOf(
          result.current.edges.find((e) => e.source === 'guarded' && e.target === 'last')
        );
      };

      it('highlights the edge after a step whose guard was false', () => {
        expect(
          edgeAfterGuarded([
            stepExec('first', ExecutionStatus.COMPLETED),
            stepExec('if_guarded', ExecutionStatus.COMPLETED),
            stepExec('last', ExecutionStatus.COMPLETED),
          ])
        ).toBe(true);
      });

      it('leaves the edge grey when the step itself ran and failed', () => {
        expect(
          edgeAfterGuarded([
            stepExec('first', ExecutionStatus.COMPLETED),
            stepExec('if_guarded', ExecutionStatus.COMPLETED),
            stepExec('guarded', ExecutionStatus.FAILED),
          ])
        ).toBe(false);
      });

      it('leaves the edge grey while the guard has not been evaluated', () => {
        expect(edgeAfterGuarded([stepExec('first', ExecutionStatus.COMPLETED)])).toBe(false);
      });

      describe('the node itself', () => {
        const skippedOf = (stepExecutions: WorkflowStepExecutionDto[]): unknown => {
          const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
          return result.current.nodes.find((n) => n.id === 'guarded')?.data.skippedByGuard;
        };

        it('is marked as skipped when its guard was false', () => {
          expect(
            skippedOf([
              stepExec('first', ExecutionStatus.COMPLETED),
              stepExec('if_guarded', ExecutionStatus.COMPLETED),
              stepExec('last', ExecutionStatus.COMPLETED),
            ])
          ).toBe(true);
        });

        it('is not marked when the step itself ran', () => {
          expect(
            skippedOf([
              stepExec('if_guarded', ExecutionStatus.COMPLETED),
              stepExec('guarded', ExecutionStatus.FAILED),
            ])
          ).toBeFalsy();
        });

        it('is not marked while the guard has not been evaluated, or with no run at all', () => {
          expect(skippedOf([stepExec('first', ExecutionStatus.COMPLETED)])).toBeFalsy();
          expect(skippedOf([])).toBeFalsy();
        });
      });
    });

    describe('a step that failed but continued', () => {
      // The engine marks the failed step's `state` with `continued` when `on-failure: continue`
      // caught the error; the run goes on to the next node, and the edge there says so.
      const CONTINUED = { continued: true };

      it('draws the edge to the next step as continued, with a label', () => {
        const workflow = minimal({
          steps: [
            { name: 'flaky', type: 'http' },
            { name: 'next', type: 'http' },
            { name: 'last', type: 'http' },
          ] as unknown as WorkflowYaml['steps'],
        });
        const stepExecutions = [
          stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
          stepExec('next', ExecutionStatus.COMPLETED),
          stepExec('last', ExecutionStatus.COMPLETED),
        ];
        const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
        const { edges } = result.current;

        const out = edges.find((e) => e.source === 'flaky' && e.target === 'next');
        expect(continuedOf(out)).toBe(true);
        expect(labelOf(out)).toBe('continued');
        // It ends at the next node: the edge after that one is an ordinary green one.
        const onwards = edges.find((e) => e.source === 'next' && e.target === 'last');
        expect(continuedOf(onwards)).toBeFalsy();
        expect(traversedOf(onwards)).toBe(true);
      });

      it('carries the continued path through the join of an if to the node after it', () => {
        const workflow = minimal({
          steps: [
            {
              name: 'gate',
              type: 'if',
              condition: 'x > 1',
              steps: [{ name: 'flaky', type: 'http' }],
              else: [{ name: 'other', type: 'http' }],
            },
            { name: 'after', type: 'http' },
          ] as unknown as WorkflowYaml['steps'],
        });
        const stepExecutions = [
          stepExec('gate', ExecutionStatus.COMPLETED),
          stepExec('flaky', ExecutionStatus.FAILED, { gate: 'gate', scopeId: 'true' }, CONTINUED),
          stepExec('after', ExecutionStatus.COMPLETED),
        ];
        const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));
        const { edges } = result.current;

        const intoJoin = edges.find((e) => e.source === 'flaky' && e.target === 'gate-join');
        const outOfJoin = edges.find((e) => e.source === 'gate-join' && e.target === 'after');
        expect(continuedOf(intoJoin)).toBe(true);
        expect(labelOf(intoJoin)).toBe('continued');
        // Same colour all the way to the next node, but the label is said once.
        expect(continuedOf(outOfJoin)).toBe(true);
        expect(labelOf(outOfJoin)).toBeUndefined();
        // The branch that did not run stays grey.
        const notTaken = edges.find((e) => e.source === 'other' && e.target === 'gate-join');
        expect(continuedOf(notTaken)).toBeFalsy();
        expect(traversedOf(notTaken)).toBe(false);
      });

      it('leaves a failure that was not continued past grey, with no label', () => {
        const workflow = minimal({
          steps: [
            { name: 'flaky', type: 'http' },
            { name: 'next', type: 'http' },
          ] as unknown as WorkflowYaml['steps'],
        });
        const stepExecutions = [stepExec('flaky', ExecutionStatus.FAILED)];
        const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));

        const out = result.current.edges.find((e) => e.source === 'flaky' && e.target === 'next');
        expect(continuedOf(out)).toBeFalsy();
        expect(labelOf(out)).toBeUndefined();
        expect(traversedOf(out)).toBe(false);
      });

      it('still sees the marker when a later execution of the same step carries none', () => {
        // With a fallback the engine writes two records for the step; the marker is on the first.
        const workflow = minimal({
          steps: [
            { name: 'flaky', type: 'http' },
            { name: 'next', type: 'http' },
          ] as unknown as WorkflowYaml['steps'],
        });
        const stepExecutions = [
          stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
          stepExec('flaky', ExecutionStatus.FAILED),
          stepExec('next', ExecutionStatus.COMPLETED),
        ];
        const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));

        const out = result.current.edges.find((e) => e.source === 'flaky' && e.target === 'next');
        expect(continuedOf(out)).toBe(true);
      });

      describe('with a fallback', () => {
        // The failure goes down the fallback lane and the run then goes on because of `continue`,
        // so the lane leads nowhere: only the edge leaving the step may be lit into the next one.
        const withFallback = (
          fallback: Array<Record<string, unknown>>,
          onFailure: Record<string, unknown> = { continue: true }
        ) =>
          minimal({
            steps: [
              { name: 'flaky', type: 'http', 'on-failure': { fallback, ...onFailure } },
              { name: 'next', type: 'http' },
            ] as unknown as WorkflowYaml['steps'],
          });
        const edgeBetween = (
          edges: ReturnType<typeof useWorkflowLayout>['edges'],
          source: string,
          target: string
        ) => edges.find((e) => e.source === source && e.target === target);

        it('does not light the way out of the fallback lane when the step continued', () => {
          const workflow = withFallback([{ name: 'notify', type: 'console' }]);
          const stepExecutions = [
            stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
            stepExec('flaky', ExecutionStatus.FAILED),
            stepExec('notify', ExecutionStatus.COMPLETED),
            stepExec('next', ExecutionStatus.COMPLETED),
          ];
          const { edges } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions })).result
            .current;

          const intoFallback = edgeBetween(edges, 'flaky', 'notify');
          const fromStep = edgeBetween(edges, 'flaky', 'next');
          const fromFallback = edgeBetween(edges, 'notify', 'next');
          expect(traversedOf(intoFallback)).toBe(true);
          expect(continuedOf(fromStep)).toBe(true);
          expect(labelOf(fromStep)).toBe('continued');
          expect(traversedOf(fromFallback)).toBe(false);
          expect(continuedOf(fromFallback)).toBeFalsy();
        });

        it('lights the empty branch of an if inside a loop in the lane of a step that continued', () => {
          // The bypass of a one-sided `if` inside a `foreach` belongs to the lane: its edges are
          // not ways out of it, so the branch the gate took is lit.
          const workflow = withFallback([
            {
              name: 'loop',
              type: 'foreach',
              foreach: '["a","b"]',
              steps: [
                {
                  name: 'gate',
                  type: 'if',
                  condition: '${{ false }}',
                  steps: [{ name: 'inner', type: 'console' }],
                },
              ],
            },
          ]);
          const stepExecutions = [
            stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
            stepExec('flaky', ExecutionStatus.FAILED),
            stepExec('loop', ExecutionStatus.COMPLETED),
            stepExec('gate', ExecutionStatus.COMPLETED),
          ];
          const { edges } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions })).result
            .current;

          const intoBypass = edges.filter(
            (e) => e.source === 'gate' && e.target.includes('bypass')
          );
          expect(intoBypass).toHaveLength(1);
          expect(traversedOf(intoBypass[0])).toBe(true);
        });

        it('re-evaluates the lane exit when the marker arrives after the fallback ran', () => {
          // A live run: the fallback has finished, and the engine writes the marker a moment later.
          const workflow = withFallback([{ name: 'notify', type: 'console' }]);
          const fallbackRan = [
            stepExec('flaky', ExecutionStatus.RUNNING),
            stepExec('flaky', ExecutionStatus.FAILED),
            stepExec('notify', ExecutionStatus.COMPLETED),
          ];
          const { result, rerender } = renderHook(
            ({ stepExecutions }) => useWorkflowLayout({ workflow, stepExecutions }),
            { initialProps: { stepExecutions: fallbackRan } }
          );
          expect(traversedOf(edgeBetween(result.current.edges, 'notify', 'next'))).toBe(true);

          rerender({
            stepExecutions: [
              stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
              stepExec('flaky', ExecutionStatus.FAILED),
              stepExec('notify', ExecutionStatus.COMPLETED),
            ],
          });

          expect(traversedOf(edgeBetween(result.current.edges, 'notify', 'next'))).toBe(false);
          expect(continuedOf(edgeBetween(result.current.edges, 'flaky', 'next'))).toBe(true);
        });

        it('still lights the edge into the lane for a step that did not continue', () => {
          // Without `continue` the lane has no way out in the graph: the failure ends the run.
          const workflow = withFallback([{ name: 'notify', type: 'console' }], {});
          const stepExecutions = [
            stepExec('flaky', ExecutionStatus.FAILED),
            stepExec('notify', ExecutionStatus.COMPLETED),
          ];
          const { edges } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions })).result
            .current;

          expect(traversedOf(edgeBetween(edges, 'flaky', 'notify'))).toBe(true);
          expect(continuedOf(edgeBetween(edges, 'flaky', 'next'))).toBeFalsy();
        });

        it('only unlights the edge that leaves a lane of several steps', () => {
          const workflow = withFallback([
            { name: 'notify', type: 'console' },
            { name: 'cleanup', type: 'console' },
          ]);
          const stepExecutions = [
            stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
            stepExec('flaky', ExecutionStatus.FAILED),
            stepExec('notify', ExecutionStatus.COMPLETED),
            stepExec('cleanup', ExecutionStatus.COMPLETED),
            stepExec('next', ExecutionStatus.COMPLETED),
          ];
          const { edges } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions })).result
            .current;

          expect(traversedOf(edgeBetween(edges, 'notify', 'cleanup'))).toBe(true);
          expect(traversedOf(edgeBetween(edges, 'cleanup', 'next'))).toBe(false);
        });

        it('unlights the way out of a lane that ends in an if, not the edges into its join', () => {
          const workflow = withFallback([
            {
              name: 'route',
              type: 'if',
              condition: 'x > 1',
              steps: [{ name: 'notify', type: 'console' }],
              else: [{ name: 'other', type: 'console' }],
            },
          ]);
          const stepExecutions = [
            stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
            stepExec('flaky', ExecutionStatus.FAILED),
            stepExec('route', ExecutionStatus.COMPLETED),
            stepExec('notify', ExecutionStatus.COMPLETED, { gate: 'route', scopeId: 'true' }),
            stepExec('next', ExecutionStatus.COMPLETED),
          ];
          const { edges } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions })).result
            .current;

          expect(traversedOf(edgeBetween(edges, 'notify', 'route-join'))).toBe(true);
          expect(traversedOf(edgeBetween(edges, 'route-join', 'next'))).toBe(false);
          expect(continuedOf(edgeBetween(edges, 'flaky', 'next'))).toBe(true);
        });

        it('does not draw the way out of the lane as continued when the last fallback step continued too', () => {
          const workflow = withFallback([
            { name: 'notify', type: 'console', 'on-failure': { continue: true } },
          ]);
          const stepExecutions = [
            stepExec('flaky', ExecutionStatus.FAILED, undefined, CONTINUED),
            stepExec('flaky', ExecutionStatus.FAILED),
            stepExec('notify', ExecutionStatus.FAILED, undefined, CONTINUED),
            stepExec('next', ExecutionStatus.COMPLETED),
          ];
          const { edges } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions })).result
            .current;

          const fromFallback = edgeBetween(edges, 'notify', 'next');
          expect(continuedOf(fromFallback)).toBeFalsy();
          expect(labelOf(fromFallback)).toBeUndefined();
          expect(traversedOf(fromFallback)).toBe(false);
          expect(continuedOf(edgeBetween(edges, 'flaky', 'next'))).toBe(true);
        });
      });

      it('paints continued edges last, over the grey ones sharing their trunk', () => {
        const workflow = minimal({
          steps: [
            {
              name: 'gate',
              type: 'if',
              condition: 'x > 1',
              steps: [{ name: 'flaky', type: 'http' }],
              else: [{ name: 'other', type: 'http' }],
            },
            { name: 'after', type: 'http' },
          ] as unknown as WorkflowYaml['steps'],
        });
        const stepExecutions = [
          stepExec('gate', ExecutionStatus.COMPLETED),
          stepExec('flaky', ExecutionStatus.FAILED, { gate: 'gate', scopeId: 'true' }, CONTINUED),
        ];
        const { edges } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions })).result
          .current;

        const order = (source: string, target: string) =>
          edges.findIndex((e) => e.source === source && e.target === target);
        expect(order('flaky', 'gate-join')).toBeGreaterThan(order('other', 'gate-join'));
      });
    });

    describe('with several triggers', () => {
      const workflow = minimal({
        triggers: [
          { type: 'manual', enabled: true },
          { type: 'scheduled', enabled: true, with: { every: '1d' } },
        ] as unknown as WorkflowYaml['triggers'],
        steps: [{ name: 'first', type: 'http' }] as unknown as WorkflowYaml['steps'],
      });
      const stepExecutions = [stepExec('first', ExecutionStatus.COMPLETED)];
      const triggerStatus = (
        nodes: ReturnType<typeof useWorkflowLayout>['nodes'],
        id: string
      ): string | undefined =>
        (
          nodes.find((n) => n.id === id)?.data as
            | { stepExecution?: { status?: string } }
            | undefined
        )?.stepExecution?.status;

      it('lights only the trigger that fired the run', () => {
        const { result } = renderHook(() =>
          useWorkflowLayout({ workflow, stepExecutions, triggeredBy: 'manual' })
        );
        const { nodes, edges } = result.current;

        expect(triggerStatus(nodes, 'manual')).toBe(ExecutionStatus.COMPLETED);
        expect(triggerStatus(nodes, 'scheduled')).toBeUndefined();
        expect(traversedOf(edges.find((e) => e.source === 'manual'))).toBe(true);
        expect(traversedOf(edges.find((e) => e.source === 'scheduled'))).toBe(false);
      });

      it('lights no trigger when triggeredBy matches none of them', () => {
        const { result } = renderHook(() =>
          useWorkflowLayout({ workflow, stepExecutions, triggeredBy: 'alert' })
        );
        const { nodes, edges } = result.current;

        expect(triggerStatus(nodes, 'manual')).toBeUndefined();
        expect(triggerStatus(nodes, 'scheduled')).toBeUndefined();
        expect(traversedOf(edges.find((e) => e.source === 'manual'))).toBe(false);
        expect(traversedOf(edges.find((e) => e.source === 'scheduled'))).toBe(false);
      });

      it('lights every trigger when the caller does not say which one fired', () => {
        const { result } = renderHook(() => useWorkflowLayout({ workflow, stepExecutions }));

        expect(triggerStatus(result.current.nodes, 'manual')).toBe(ExecutionStatus.COMPLETED);
        expect(triggerStatus(result.current.nodes, 'scheduled')).toBe(ExecutionStatus.COMPLETED);
      });
    });
  });
  describe('join and bypass lane anchors', () => {
    interface HandleBox {
      type: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }
    // Where React Flow puts an edge end: the near side of the box for a target, the far side for a source.
    const anchorOf = (handle: HandleBox, horizontal: boolean): number[] =>
      handle.type === 'target'
        ? horizontal
          ? [handle.x, handle.y + handle.height / 2]
          : [handle.x + handle.width / 2, handle.y]
        : horizontal
          ? [handle.x + handle.width, handle.y + handle.height / 2]
          : [handle.x + handle.width / 2, handle.y + handle.height];
    const laneAnchors = (direction: 'TB' | 'LR') => {
      const workflow = minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'then_step', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      });
      const { result } = renderHook(() => useWorkflowLayout({ workflow, direction }));
      const join = result.current.nodes.find((n) => n.id === 'gate-join');
      const handles = (join as unknown as { handles: HandleBox[] }).handles;
      const horizontal = direction === 'LR';
      return {
        target: anchorOf(
          handles.find((h) => h.type === 'target')!,
          horizontal
        ),
        source: anchorOf(
          handles.find((h) => h.type === 'source')!,
          horizontal
        ),
      };
    };

    it.each(['TB', 'LR'] as const)(
      'ends the edges into a join where the edge out of it starts (%s)',
      (direction) => {
        const { target, source } = laneAnchors(direction);

        expect(source).toEqual(target);
      }
    );
  });
  describe('layout cache key', () => {
    const switchWorkflow = (cases: unknown[]) =>
      minimal({
        steps: [
          {
            name: 'router',
            type: 'switch',
            expression: 'v',
            cases,
            default: [{ name: 'fallback', type: 'http' }],
          },
        ] as unknown as WorkflowYaml['steps'],
      });
    const filledCase = (match: string) => ({ match, steps: [{ name: 'on_a', type: 'http' }] });
    const emptyCase = (match: string) => ({ match, steps: [] });
    const emptyCaseLane = (nodes: Array<{ id: string }>) =>
      nodes.find((n) => n.id === 'router-case-1-bypass') as
        | { position: { x: number; y: number }; width?: number }
        | undefined;
    const renderLayout = (workflow: WorkflowYaml) =>
      renderHook(({ current }) => useWorkflowLayout({ workflow: current }), {
        initialProps: { current: workflow },
      });

    it('lays out an empty switch case appended later, instead of leaving it at the origin', () => {
      const { result, rerender } = renderLayout(switchWorkflow([filledCase('a')]));
      const grown = switchWorkflow([filledCase('a'), emptyCase('b')]);
      rerender({ current: grown });

      const fresh = emptyCaseLane(renderLayout(grown).result.current.nodes);
      const updated = emptyCaseLane(result.current.nodes);
      expect(fresh?.position).not.toEqual({ x: 0, y: 0 });
      expect(updated?.position).toEqual(fresh?.position);
    });

    it('re-reserves room when the label of an empty branch changes', () => {
      const { result, rerender } = renderLayout(switchWorkflow([filledCase('a'), emptyCase('b')]));
      const relabelled = switchWorkflow([filledCase('a'), emptyCase('a_much_longer_label_for_it')]);
      rerender({ current: relabelled });

      const fresh = emptyCaseLane(renderLayout(relabelled).result.current.nodes);
      expect(emptyCaseLane(result.current.nodes)?.width).toBe(fresh?.width);
    });

    it('does not re-run the layout when the label of a non-empty case changes', () => {
      const onPerfMark = jest.fn();
      const { rerender } = renderHook(
        ({ current }) => useWorkflowLayout({ workflow: current, onPerfMark }),
        {
          initialProps: { current: switchWorkflow([filledCase('a')]) },
        }
      );
      const layoutRuns = () =>
        onPerfMark.mock.calls.filter(([name]) => name === 'layout_ms').length;
      expect(layoutRuns()).toBe(1);

      rerender({ current: switchWorkflow([filledCase('renamed_case')]) });
      expect(layoutRuns()).toBe(1);
    });

    it('does not re-run the layout or transform when only the callback identities change', () => {
      const workflow = switchWorkflow([filledCase('a')]);
      const marks: string[] = [];
      const { rerender } = renderHook(
        ({ onPerfMark, onLayoutFailed }) =>
          useWorkflowLayout({ workflow, onPerfMark, onLayoutFailed }),
        {
          initialProps: {
            onPerfMark: (name: string) => marks.push(name),
            onLayoutFailed: (_reason: string) => {},
          },
        }
      );
      expect(marks.filter((name) => name === 'layout_ms')).toHaveLength(1);
      expect(marks.filter((name) => name === 'transform_ms')).toHaveLength(1);

      rerender({
        onPerfMark: (name: string) => marks.push(name),
        onLayoutFailed: (_reason: string) => {},
      });
      expect(marks.filter((name) => name === 'layout_ms')).toHaveLength(1);
      expect(marks.filter((name) => name === 'transform_ms')).toHaveLength(1);
    });

    it('reports a failed layout through onLayoutFailed and layoutError', () => {
      const layoutSpy = jest
        .spyOn(layoutPipeline, 'computeWorkflowLayout')
        .mockImplementation(() => {
          throw new Error('cyclic compound graph');
        });
      try {
        const onLayoutFailed = jest.fn();
        const { result } = renderHook(() =>
          useWorkflowLayout({ workflow: switchWorkflow([filledCase('a')]), onLayoutFailed })
        );

        expect(result.current.layoutError).toBe('cyclic compound graph');
        expect(onLayoutFailed).toHaveBeenCalledWith('cyclic compound graph');
      } finally {
        layoutSpy.mockRestore();
      }
    });

    it('has no layoutError when the layout succeeds', () => {
      const { result } = renderLayout(switchWorkflow([filledCase('a')]));
      expect(result.current.layoutError).toBeUndefined();
    });

    it('lays out a precomputed `transformed` passed without a workflow', () => {
      const transformed = transformWorkflowToGraph(switchWorkflow([filledCase('a')]));
      const { result } = renderHook(() => useWorkflowLayout({ workflow: undefined, transformed }));
      const fromWorkflow = renderLayout(switchWorkflow([filledCase('a')])).result.current;

      expect(result.current.nodes.length).toBeGreaterThan(0);
      expect(result.current.nodes.map(({ id, position }) => ({ id, position }))).toEqual(
        fromWorkflow.nodes.map(({ id, position }) => ({ id, position }))
      );
    });

    it('re-runs the layout when a new `transformed` changes the structure', () => {
      const onPerfMark = jest.fn();
      const { rerender } = renderHook(
        ({ transformed }) => useWorkflowLayout({ workflow: undefined, transformed, onPerfMark }),
        {
          initialProps: {
            transformed: transformWorkflowToGraph(switchWorkflow([filledCase('a')])),
          },
        }
      );
      const layoutRuns = () =>
        onPerfMark.mock.calls.filter(([name]) => name === 'layout_ms').length;
      expect(layoutRuns()).toBe(1);

      rerender({
        transformed: transformWorkflowToGraph(switchWorkflow([filledCase('a'), emptyCase('b')])),
      });
      expect(layoutRuns()).toBe(2);
    });
  });
});

describe('useWorkflowLayout — sections', () => {
  const sectioned = minimal({
    steps: [
      { name: 'before', type: 'http' },
      {
        name: 'ingest',
        type: 'section',
        title: 'Ingest',
        steps: [
          { name: 'fetch', type: 'http' },
          { name: 'parse', type: 'http' },
        ],
      },
      { name: 'later', type: 'section', steps: [] },
    ] as unknown as WorkflowYaml['steps'],
  });

  const nodeOf = (nodes: Array<{ id: string }>, id: string) =>
    nodes.find((n) => n.id === id) as
      | { type?: string; parentId?: string; data: Record<string, unknown> }
      | undefined;

  it('renders an expanded section as a section frame around its steps', () => {
    const { result } = renderHook(() => useWorkflowLayout({ workflow: sectioned }));

    expect(nodeOf(result.current.nodes, 'ingest')).toMatchObject({
      type: 'sectionGroup',
      data: { stepType: 'section', hasBodySteps: true },
    });
    expect(nodeOf(result.current.nodes, 'fetch')?.parentId).toBe('ingest');
    expect(nodeOf(result.current.nodes, 'later')).toMatchObject({
      type: 'sectionGroup',
      data: { hasBodySteps: false },
    });
  });

  it('keeps foreach containers on their own node type', () => {
    const workflow = minimal({
      steps: [
        { name: 'loop', type: 'foreach', foreach: 'items', steps: [{ name: 'i', type: 'http' }] },
      ] as unknown as WorkflowYaml['steps'],
    });
    const { result } = renderHook(() => useWorkflowLayout({ workflow }));

    expect(nodeOf(result.current.nodes, 'loop')?.type).toBe('foreachGroup');
  });

  it('renders a collapsed section as one step node that lists what it hides', () => {
    const { result } = renderHook(() =>
      useWorkflowLayout({ workflow: sectioned, collapsedSections: new Set(['ingest']) })
    );

    expect(nodeOf(result.current.nodes, 'ingest')).toMatchObject({
      type: 'step',
      data: { section: { memberStepNames: ['fetch', 'parse'] } },
    });
    expect(nodeOf(result.current.nodes, 'fetch')).toBeUndefined();
    // The other section stays expanded.
    expect(nodeOf(result.current.nodes, 'later')?.type).toBe('sectionGroup');
  });

  describe('execution status', () => {
    it.each([
      ['expanded', undefined],
      ['collapsed', new Set(['ingest'])],
    ])('rolls the status of the steps up to the %s section', (_state, collapsedSections) => {
      const { result } = renderHook(() =>
        useWorkflowLayout({
          workflow: sectioned,
          collapsedSections,
          stepExecutions: [
            stepExec('fetch', ExecutionStatus.COMPLETED),
            stepExec('parse', ExecutionStatus.FAILED),
          ],
        })
      );

      expect(nodeOf(result.current.nodes, 'ingest')?.data).toMatchObject({
        stepExecution: { status: ExecutionStatus.FAILED },
        sectionProgress: { status: ExecutionStatus.FAILED, ran: 2, total: 2 },
      });
    });

    it('rolls up nothing for a section with no steps', () => {
      const { result } = renderHook(() =>
        useWorkflowLayout({
          workflow: sectioned,
          stepExecutions: [stepExec('fetch', ExecutionStatus.COMPLETED)],
        })
      );

      expect(nodeOf(result.current.nodes, 'later')?.data.stepExecution).toBeUndefined();
      expect(nodeOf(result.current.nodes, 'later')?.data.sectionProgress).toMatchObject({
        ran: 0,
        total: 0,
      });
    });

    it('adds no progress when there are no executions', () => {
      const { result } = renderHook(() => useWorkflowLayout({ workflow: sectioned }));

      expect(nodeOf(result.current.nodes, 'ingest')?.data.sectionProgress).toBeUndefined();
      expect(nodeOf(result.current.nodes, 'ingest')?.data.stepExecution).toBeUndefined();
    });
  });
});
