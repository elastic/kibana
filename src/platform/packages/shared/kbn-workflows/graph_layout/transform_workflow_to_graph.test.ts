/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { transformWorkflowToGraph } from './transform_workflow_to_graph';
import type { StructureSequence } from './types';
import type { WorkflowYaml } from '../spec/schema';

const minimal = (overrides: Partial<WorkflowYaml> = {}): WorkflowYaml =>
  ({
    name: 'wf',
    enabled: true,
    triggers: [{ type: 'manual', enabled: true }],
    steps: [],
    ...overrides,
  } as unknown as WorkflowYaml);

describe('transformWorkflowToGraph', () => {
  it('returns empty graph for undefined workflow', () => {
    const r = transformWorkflowToGraph(undefined);
    expect(r.nodes).toEqual([]);
    expect(r.edges).toEqual([]);
    expect(r.foreachGroups).toEqual([]);
  });

  it('connects all triggers to the first step', () => {
    const r = transformWorkflowToGraph(
      minimal({
        triggers: [
          { type: 'manual', enabled: true },
          { type: 'scheduled', enabled: true, with: { every: '1h' } },
        ] as unknown as WorkflowYaml['triggers'],
        steps: [
          { name: 'first', type: 'http', with: { url: 'x' } },
          { name: 'second', type: 'http', with: { url: 'y' } },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const triggerEdges = r.edges.filter((e) => e.target === 'first');
    expect(triggerEdges).toHaveLength(2);
    expect(
      r.nodes.filter((node) => node.type === 'trigger').map((node) => node.data.label)
    ).toEqual(['Manual', 'Scheduled']);
    // sequential
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'first', target: 'second' }));
  });

  it('skips malformed child entries instead of throwing', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [{ type: 'http' }, 'oops', null, { name: 'valid-then', type: 'http' }],
            else: [
              { name: 'bad', type: 42 },
              { name: 'valid-else', type: 'http' },
            ],
          },
          {
            name: 'fan',
            type: 'parallel',
            branches: [
              { name: 'b', steps: [{ type: 'http' }, { name: 'valid-par', type: 'http' }] },
            ],
          },
          {
            name: 'sw',
            type: 'switch',
            expression: 'x',
            cases: [{ match: 1, steps: [{ name: 'valid-case', type: 'http' }, 7] }],
            default: [{ name: 'valid-default', type: 'http' }, {}],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const stepIds = r.nodes.filter((n) => n.type === 'step').map((n) => n.id);
    expect(stepIds).toEqual(
      expect.arrayContaining([
        'gate',
        'valid-then',
        'valid-else',
        'valid-par',
        'valid-case',
        'valid-default',
      ])
    );
    expect(stepIds).toHaveLength(8);
  });

  it('does not throw for a step name longer than the slug input limit', () => {
    const longName = 'x'.repeat(2000);
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          { name: longName, type: 'if', condition: 'x', steps: [{ name: 'inner', type: 'http' }] },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    expect(r.nodes.find((n) => n.id === 'x'.repeat(1000))).toBeDefined();
  });

  it('labels unknown trigger types with the id unless getTriggerLabel is provided', () => {
    const workflow = minimal({
      triggers: [{ type: 'slack2.message', enabled: true }] as unknown as WorkflowYaml['triggers'],
    });

    const unlabeled = transformWorkflowToGraph(workflow);
    expect(unlabeled.nodes.find((node) => node.type === 'trigger')?.data.label).toBe(
      'slack2.message'
    );

    const labeled = transformWorkflowToGraph(workflow, () => 'Slack - Message');
    expect(labeled.nodes.find((node) => node.type === 'trigger')?.data.label).toBe(
      'Slack - Message'
    );
  });

  it('labels if-branch edges as true / false', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [{ name: 'thenStep', type: 'http' }],
            else: [{ name: 'elseStep', type: 'http' }],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const labels = r.edges
      .filter((e) => e.source === 'gate')
      .map((e) => e.label)
      .sort();
    expect(labels).toEqual(['false', 'true']);
  });

  it('promotes top-level foreach to a group container', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'loop',
            type: 'foreach',
            foreach: 'items',
            steps: [{ name: 'inner', type: 'http' }],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    expect(r.foreachGroups).toHaveLength(1);
    expect(r.foreachGroups[0].id).toBe('loop');
    // The foreach group is a self-contained folder: inner nodes are in the group,
    // not connected to the outer graph. There is no edge from the group node to
    // its inner steps in the outer edge list.
    const outerEdgesFromLoop = r.edges.filter((e) => e.source === 'loop');
    expect(outerEdgesFromLoop).toHaveLength(0);
    // The inner step lives in the group's innerNodes, not in the top-level nodes.
    expect(r.foreachGroups[0].innerNodes).toHaveLength(1);
    expect(r.foreachGroups[0].innerNodes[0].data.label).toBe('inner');
  });

  it('promotes a while step to a group container like foreach', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'poll',
            type: 'while',
            condition: '{{ count < 10 }}',
            steps: [{ name: 'inner-check', type: 'http' }],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    // The while group should appear in foreachGroups (shared container path).
    expect(r.foreachGroups).toHaveLength(1);
    expect(r.foreachGroups[0].id).toBe('poll');
    // Inner step lives inside the group, not in the top-level nodes.
    expect(r.foreachGroups[0].innerNodes).toHaveLength(1);
    expect(r.foreachGroups[0].innerNodes[0].data.label).toBe('inner-check');
    // No outer edge from the group to its inner step.
    expect(r.edges.filter((e) => e.source === 'poll')).toHaveLength(0);
    // The group node carries the real stepType so the UI can pick the right icon.
    const groupNode = r.nodes.find((n) => n.id === 'poll');
    expect(groupNode?.data.stepType).toBe('while');
  });

  it('foreach with iteration-on-failure uses steps body, not fallback, as inner nodes', () => {
    // iteration-on-failure.fallback must not overwrite the loop body.
    // If the last-wins bug regresses, innerNodes will contain only 'error-handler'
    // instead of 'item-process'.
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'loop',
            type: 'foreach',
            foreach: '{{ items }}',
            steps: [{ name: 'item-process', type: 'http' }],
            'iteration-on-failure': {
              fallback: [{ name: 'error-handler', type: 'console' }],
            },
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    expect(r.foreachGroups).toHaveLength(1);
    const group = r.foreachGroups[0];
    expect(group.innerNodes).toHaveLength(1);
    expect(group.innerNodes[0].data.label).toBe('item-process');
  });

  it('connects branch leaves to the step that follows an if', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [
              { name: 't1', type: 'http' },
              { name: 't2', type: 'http' },
            ],
            else: [
              { name: 'e1', type: 'http' },
              { name: 'e2', type: 'http' },
            ],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    // With join node: branch exits (t2, e2) feed the virtual gate-join node,
    // which then feeds 'after' as the single source.
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['gate-join']);
    // forkNodeToJoinId maps gate → gate-join.
    expect(r.forkNodeToJoinId.get('gate')).toBe('gate-join');
  });

  it('renders a bypass lane for the missing else when only the then branch is present', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [{ name: 't1', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    // Two bypass lane nodes: the else-bypass lane and the virtual gate-join node.
    expect(r.bypassLaneNodes).toHaveLength(2);
    const bypassId = r.bypassLaneNodes.find((n) => n.id !== 'gate-join')!.id;
    expect(r.nodes.find((n) => n.id === bypassId)).toBeUndefined();

    // Gate fans out to both the then-branch (t1) and the bypass lane via bus edges.
    expect(r.edges).toContainEqual(
      expect.objectContaining({ source: 'gate', target: 't1', branchType: 'then', label: 'true' })
    );
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'gate',
        target: bypassId,
        branchType: 'else',
        label: 'false',
      })
    );

    // Branch exits (t1, bypassId) feed the virtual gate-join node; gate-join feeds 'after'.
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 't1', target: 'gate-join' }));
    expect(r.edges).toContainEqual(
      expect.objectContaining({ source: bypassId, target: 'gate-join' })
    );
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['gate-join']);

    // The gate itself no longer connects directly to 'after'.
    expect(r.edges.find((e) => e.source === 'gate' && e.target === 'after')).toBeUndefined();
  });

  it('renders a bypass lane for the missing then when only the else branch is present', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            else: [{ name: 'e1', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    // Two bypass lane nodes: the then-bypass lane and the virtual gate-join node.
    expect(r.bypassLaneNodes).toHaveLength(2);
    const bypassId = r.bypassLaneNodes.find((n) => n.id !== 'gate-join')!.id;
    expect(r.nodes.find((n) => n.id === bypassId)).toBeUndefined();

    // Gate fans out to both the bypass lane (true) and else-branch (e1) via bus edges.
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'gate',
        target: bypassId,
        branchType: 'then',
        label: 'true',
      })
    );
    expect(r.edges).toContainEqual(
      expect.objectContaining({ source: 'gate', target: 'e1', branchType: 'else', label: 'false' })
    );

    // Branch exits (bypassId, e1) feed the virtual gate-join node; gate-join feeds 'after'.
    expect(r.edges).toContainEqual(
      expect.objectContaining({ source: bypassId, target: 'gate-join' })
    );
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'e1', target: 'gate-join' }));
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['gate-join']);

    // The gate itself no longer connects directly to 'after'.
    expect(r.edges.find((e) => e.source === 'gate' && e.target === 'after')).toBeUndefined();
  });

  it('produces unique ids for duplicate step names via slug allocator', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          { name: 'Notify', type: 'http' },
          { name: 'Notify', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const ids = r.nodes.filter((n) => n.type === 'step').map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('nests foreach group inside an if-branch', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [
              {
                name: 'loop',
                type: 'foreach',
                foreach: 'items',
                steps: [{ name: 'inner', type: 'http' }],
              },
            ],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    expect(r.foreachGroups).toHaveLength(1);
    expect(r.foreachGroups[0].id).toBe('loop');
    // The gate's true path goes to the foreach group node.
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'gate', target: 'loop' }));
  });

  it('handles parallel with N non-empty branches', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'par',
            type: 'parallel',
            branches: [
              { name: 'a', steps: [{ name: 'a1', type: 'http' }] },
              { name: 'b', steps: [{ name: 'b1', type: 'http' }] },
              { name: 'c', steps: [{ name: 'c1', type: 'http' }] },
            ],
          },
          { name: 'join', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    // Branch leaves (a1, b1, c1) feed the virtual par-join node; par-join feeds 'join'.
    const sourcesIntoParJoin = r.edges
      .filter((e) => e.target === 'par-join')
      .map((e) => e.source)
      .sort();
    expect(sourcesIntoParJoin).toEqual(['a1', 'b1', 'c1']);
    const sourcesIntoJoin = r.edges.filter((e) => e.target === 'join').map((e) => e.source);
    expect(sourcesIntoJoin).toEqual(['par-join']);
  });

  it('emits bypass lane nodes for empty parallel branches (one bypass per branch)', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'par',
            type: 'parallel',
            branches: [
              { name: 'a', steps: [] },
              { name: 'b', steps: [] },
            ],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    // Each empty branch gets a bypass lane node so the labeled edge renders.
    // The virtual par-join node consolidates all branch exits; only par-join feeds 'after'.
    const branchBypassIds = r.bypassLaneNodes.filter((n) => n.id !== 'par-join').map((n) => n.id);
    expect(branchBypassIds).toHaveLength(2);
    expect(branchBypassIds.every((s) => s.startsWith('par-branch-'))).toBe(true);
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['par-join']);
  });

  // ── switch ────────────────────────────────────────────────────────────────

  it('labels switch-case edges with the match value and the default edge as "default" (Rule 1 + 2)', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'sw',
            type: 'switch',
            expression: '{{ steps.check.output.status }}',
            cases: [
              { match: 'success', steps: [{ name: 'on_success', type: 'http' }] },
              { match: 'error', steps: [{ name: 'on_error', type: 'http' }] },
            ],
            default: [{ name: 'on_unknown', type: 'http' }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const fromGate = r.edges.filter((e) => e.source === 'sw');
    const labels = fromGate.map((e) => e.label).sort();
    expect(labels).toEqual(['default', 'error', 'success']);
    // Case sub-step nodes exist (IdAllocator slugifies underscores to hyphens)
    expect(r.nodes.map((n) => n.id)).toEqual(
      expect.arrayContaining(['on-success', 'on-error', 'on-unknown'])
    );
    // With a default branch the switch is exhaustive — no plain fall-through edge from gate to 'after'.
    const plainEdgeToAfter = r.edges.find((e) => e.source === 'sw' && e.target === 'after');
    expect(plainEdgeToAfter).toBeUndefined();
    // Branch leaves connect to the virtual sw-join node; sw-join feeds 'after'.
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['sw-join']);
    // Each case/default edge carries branchType: 'switch' for bus routing.
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'sw',
        target: 'on-success',
        branchType: 'switch',
        label: 'success',
      })
    );
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'sw',
        target: 'on-error',
        branchType: 'switch',
        label: 'error',
      })
    );
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'sw',
        target: 'on-unknown',
        branchType: 'switch',
        label: 'default',
      })
    );
  });

  it('synthesizes a labeled default bypass lane when no explicit default (Rule 3)', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'sw',
            type: 'switch',
            expression: '{{ steps.x.output.v }}',
            cases: [{ match: 'a', steps: [{ name: 'on_a', type: 'http' }] }],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    // Two bypass lane nodes: the default-bypass lane and the virtual sw-join node.
    expect(r.bypassLaneNodes).toHaveLength(2);
    const bypassId = r.bypassLaneNodes.find((n) => n.id !== 'sw-join')!.id;
    expect(r.nodes.find((n) => n.id === bypassId)).toBeUndefined();

    // Gate fans out to the bypass lane via a labeled switch-bus edge.
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'sw',
        target: bypassId,
        branchType: 'switch',
        label: 'default',
      })
    );

    // No bare fall-through edge from the gate directly to 'after'.
    expect(r.edges.find((e) => e.source === 'sw' && e.target === 'after')).toBeUndefined();

    // Branch exits (on-a, bypassId) feed the virtual sw-join node; sw-join feeds 'after'.
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['sw-join']);

    // The labeled case edge is unaffected.
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'sw',
        target: 'on-a',
        branchType: 'switch',
        label: 'a',
      })
    );
  });

  it('synthesizes labeled bypass lanes for empty switch cases', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'sw',
            type: 'switch',
            expression: '{{ steps.x.output.v }}',
            cases: [
              { match: 'draft', steps: [] },
              { match: 'ready', steps: [{ name: 'on_ready', type: 'http' }] },
            ],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    const fromGate = r.edges.filter((e) => e.source === 'sw');
    expect(fromGate.map((e) => e.label).sort()).toEqual(['default', 'draft', 'ready']);
    expect(r.bypassLaneNodes.length).toBeGreaterThanOrEqual(2);
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'sw',
        branchType: 'switch',
        label: 'draft',
      })
    );
  });

  it('chains multiple steps inside a switch case sequentially', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'sw',
            type: 'switch',
            expression: '{{ x }}',
            cases: [
              {
                match: 'go',
                steps: [
                  { name: 'step1', type: 'http' },
                  { name: 'step2', type: 'http' },
                ],
              },
            ],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'step1', target: 'step2' }));
  });

  it('emits bypass lane nodes for empty if branches (one per branch)', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [],
            else: [],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    // Each empty branch gets a bypass lane node so the labeled edge renders.
    // The virtual gate-join node consolidates both bypass exits; gate-join feeds 'after'.
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['gate-join']);
    // All three bypass lane nodes (then-bypass, else-bypass, gate-join) start with 'gate-'.
    expect(r.bypassLaneNodes.every((n) => n.id.startsWith('gate-'))).toBe(true);
    const edgeIds = r.edges.map((e) => e.id);
    expect(edgeIds.length).toBe(new Set(edgeIds).size);
  });

  it('emits unique edge ids when all parallel branches are empty', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'par',
            type: 'parallel',
            branches: [
              { name: 'a', steps: [] },
              { name: 'b', steps: [] },
            ],
          },
          { name: 'after', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const edgeIds = r.edges.map((e) => e.id);
    expect(edgeIds.length).toBe(new Set(edgeIds).size);
    // Virtual par-join node consolidates both branch exits; par-join is the single source into 'after'.
    const sourcesIntoAfter = r.edges.filter((e) => e.target === 'after').map((e) => e.source);
    expect(sourcesIntoAfter).toEqual(['par-join']);
  });
});

// ─── nodeRefs ────────────────────────────────────────────────────────────────
describe('transformWorkflowToGraph — nodeRefs', () => {
  it('returns an empty nodeRefs map for undefined workflow', () => {
    const r = transformWorkflowToGraph(undefined);
    expect(r.nodeRefs).toEqual({});
  });

  it('maps trigger node id to kind:trigger with correct index and type', () => {
    const r = transformWorkflowToGraph(
      minimal({
        triggers: [{ type: 'manual', enabled: true }] as unknown as WorkflowYaml['triggers'],
        steps: [],
      })
    );
    const triggerNode = r.nodes.find((n) => n.type === 'trigger');
    expect(triggerNode).toBeDefined();
    expect(r.nodeRefs[triggerNode!.id]).toEqual({
      kind: 'trigger',
      triggerIndex: 0,
      triggerType: 'manual',
    });
  });

  it('maps multiple triggers by declaration index — two triggers of the same type', () => {
    // This is the case the old "one trigger per type" heuristic would have got wrong.
    const r = transformWorkflowToGraph(
      minimal({
        triggers: [
          { type: 'alert', enabled: true },
          { type: 'alert', enabled: true },
        ] as unknown as WorkflowYaml['triggers'],
        steps: [],
      })
    );
    const triggerNodes = r.nodes.filter((n) => n.type === 'trigger');
    expect(triggerNodes).toHaveLength(2);
    // Each maps to its own index; types are both 'alert' but indices differ.
    const refs = triggerNodes.map((n) => r.nodeRefs[n.id]);
    expect(refs).toContainEqual({ kind: 'trigger', triggerIndex: 0, triggerType: 'alert' });
    expect(refs).toContainEqual({ kind: 'trigger', triggerIndex: 1, triggerType: 'alert' });
    // The two node ids must be different.
    expect(triggerNodes[0].id).not.toEqual(triggerNodes[1].id);
  });

  it('maps regular step node id to kind:step with the exact step name', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          { name: 'fetch-data', type: 'http', with: { url: 'x' } },
          { name: 'send-alert', type: 'http', with: { url: 'y' } },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const fetchNode = r.nodes.find((n) => 'label' in n.data && n.data.label === 'fetch-data');
    const alertNode = r.nodes.find((n) => 'label' in n.data && n.data.label === 'send-alert');
    expect(fetchNode).toBeDefined();
    expect(alertNode).toBeDefined();
    expect(r.nodeRefs[fetchNode!.id]).toEqual({ kind: 'step', stepName: 'fetch-data' });
    expect(r.nodeRefs[alertNode!.id]).toEqual({ kind: 'step', stepName: 'send-alert' });
  });

  it('maps the foreach container node to kind:step with the foreach step name', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'loop-over-items',
            type: 'foreach',
            each: '{{ items }}',
            steps: [{ name: 'inner-step', type: 'http', with: { url: 'x' } }],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const groupNode = r.nodes.find((n) => n.type === 'foreachGroup');
    const innerNode = r.foreachGroups[0]?.innerNodes[0];
    expect(groupNode).toBeDefined();
    expect(innerNode).toBeDefined();
    expect(r.nodeRefs[groupNode!.id]).toEqual({ kind: 'step', stepName: 'loop-over-items' });
    expect(r.nodeRefs[innerNode!.id]).toEqual({ kind: 'step', stepName: 'inner-step' });
  });

  it('maps branch-body step nodes inside an if block to kind:step', () => {
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'gate',
            type: 'if',
            condition: 'x > 1',
            steps: [{ name: 'then-step', type: 'http' }],
            else: [{ name: 'else-step', type: 'http' }],
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    const gateNode = r.nodes.find((n) => 'label' in n.data && n.data.label === 'gate');
    const thenNode = r.nodes.find((n) => 'label' in n.data && n.data.label === 'then-step');
    const elseNode = r.nodes.find((n) => 'label' in n.data && n.data.label === 'else-step');
    expect(r.nodeRefs[gateNode!.id]).toEqual({ kind: 'step', stepName: 'gate' });
    expect(r.nodeRefs[thenNode!.id]).toEqual({ kind: 'step', stepName: 'then-step' });
    expect(r.nodeRefs[elseNode!.id]).toEqual({ kind: 'step', stepName: 'else-step' });
  });

  it('covers every node id — no node is missing from nodeRefs', () => {
    // A complex workflow with triggers + flat steps + if + parallel.
    const r = transformWorkflowToGraph(
      minimal({
        triggers: [
          { type: 'manual', enabled: true },
          { type: 'scheduled', enabled: true, with: { every: '1h' } },
        ] as unknown as WorkflowYaml['triggers'],
        steps: [
          { name: 'first', type: 'http', with: { url: 'x' } },
          {
            name: 'fan-out',
            type: 'parallel',
            branches: [
              { name: 'branch-a', steps: [{ name: 'step-a', type: 'http' }] },
              { name: 'branch-b', steps: [{ name: 'step-b', type: 'http' }] },
            ],
          },
          { name: 'last', type: 'http', with: { url: 'z' } },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    // Collect all node ids from nodes + foreachGroup inner nodes.
    // Bypass lane nodes live in r.bypassLaneNodes (not r.nodes) and are
    // intentionally absent from nodeRefs.
    const allIds = [
      ...r.nodes.map((n) => n.id),
      ...r.foreachGroups.flatMap((g) => g.innerNodes.map((n) => n.id)),
    ];
    for (const id of allIds) {
      expect(r.nodeRefs).toHaveProperty(id);
    }
  });

  describe('bypass lane fan-in structure', () => {
    it('bypass lane id appears as a fan-in edge source for a then-only if', () => {
      const r = transformWorkflowToGraph(
        minimal({
          steps: [
            {
              name: 'gate',
              type: 'if',
              condition: 'x',
              steps: [{ name: 'bye', type: 'http' }],
            } as unknown as WorkflowYaml['steps'][number],
            { name: 'next', type: 'http' } as unknown as WorkflowYaml['steps'][number],
          ] as unknown as WorkflowYaml['steps'],
        })
      );
      // Two bypass nodes: the else-bypass lane and the virtual gate-join node.
      expect(r.bypassLaneNodes).toHaveLength(2);
      const bypassId = r.bypassLaneNodes.find((n) => n.id !== 'gate-join')!.id;
      // Branch exits (bye, bypassId) feed gate-join; gate-join is the single source into 'next'.
      expect(r.edges).toContainEqual(
        expect.objectContaining({ source: 'bye', target: 'gate-join' })
      );
      expect(r.edges).toContainEqual(
        expect.objectContaining({ source: bypassId, target: 'gate-join' })
      );
      const fanInEdges = r.edges.filter((e) => e.target === 'next');
      expect(fanInEdges).toHaveLength(1);
      expect(fanInEdges[0].source).toBe('gate-join');
    });

    it('bypass lane id appears as a fan-in edge source for an else-only if', () => {
      const r = transformWorkflowToGraph(
        minimal({
          steps: [
            {
              name: 'gate',
              type: 'if',
              condition: 'x',
              steps: [],
              else: [{ name: 'bye', type: 'http' }],
            } as unknown as WorkflowYaml['steps'][number],
            { name: 'next', type: 'http' } as unknown as WorkflowYaml['steps'][number],
          ] as unknown as WorkflowYaml['steps'],
        })
      );
      // Two bypass nodes: the then-bypass lane and the virtual gate-join node.
      expect(r.bypassLaneNodes).toHaveLength(2);
      const bypassId = r.bypassLaneNodes.find((n) => n.id !== 'gate-join')!.id;
      // Branch exits (bypassId, bye) feed gate-join; gate-join is the single source into 'next'.
      expect(r.edges).toContainEqual(
        expect.objectContaining({ source: bypassId, target: 'gate-join' })
      );
      expect(r.edges).toContainEqual(
        expect.objectContaining({ source: 'bye', target: 'gate-join' })
      );
      const fanInEdges = r.edges.filter((e) => e.target === 'next');
      expect(fanInEdges).toHaveLength(1);
      expect(fanInEdges[0].source).toBe('gate-join');
    });

    it('produces no bypass lane nodes for a plain sequential workflow', () => {
      const r = transformWorkflowToGraph(
        minimal({
          steps: [
            { name: 'a', type: 'http' } as unknown as WorkflowYaml['steps'][number],
            { name: 'b', type: 'http' } as unknown as WorkflowYaml['steps'][number],
          ] as unknown as WorkflowYaml['steps'],
        })
      );
      expect(r.bypassLaneNodes).toHaveLength(0);
    });

    it('produces exactly one bypass lane node (the virtual join) when both if branches are present', () => {
      const r = transformWorkflowToGraph(
        minimal({
          steps: [
            {
              name: 'gate',
              type: 'if',
              condition: 'x',
              steps: [{ name: 'yes', type: 'http' }],
              else: [{ name: 'no', type: 'http' }],
            } as unknown as WorkflowYaml['steps'][number],
            { name: 'next', type: 'http' } as unknown as WorkflowYaml['steps'][number],
          ] as unknown as WorkflowYaml['steps'],
        })
      );
      // Only the virtual gate-join node — no missing-branch bypass lanes.
      expect(r.bypassLaneNodes).toHaveLength(1);
      expect(r.bypassLaneNodes[0].id).toBe('gate-join');
    });

    it('produces exactly one bypass lane node (the virtual join) for a balanced parallel', () => {
      const r = transformWorkflowToGraph(
        minimal({
          steps: [
            {
              name: 'fan',
              type: 'parallel',
              branches: [
                { name: 'a', steps: [{ name: 'step-a', type: 'http' }] },
                { name: 'b', steps: [{ name: 'step-b', type: 'http' }] },
              ],
            } as unknown as WorkflowYaml['steps'][number],
            { name: 'next', type: 'http' } as unknown as WorkflowYaml['steps'][number],
          ] as unknown as WorkflowYaml['steps'],
        })
      );
      // Only the virtual fan-join node — no missing-branch bypass lanes.
      expect(r.bypassLaneNodes).toHaveLength(1);
      expect(r.bypassLaneNodes[0].id).toBe('fan-join');
    });

    it('does not hoist bypass lane nodes from inside a foreach body to the top level', () => {
      // An unbalanced `if` (then-only) inside a `foreach` produces one bypass node
      // for the missing else branch. That bypass node must stay on the foreach
      // group only — NOT also appear in the top-level bypassLaneNodes list, which
      // would cause a duplicate node id when the layout pipeline feeds both the
      // standalone list and each group's list to dagre.
      const r = transformWorkflowToGraph(
        minimal({
          steps: [
            {
              name: 'loop',
              type: 'foreach',
              value: '{{ steps }}',
              steps: [
                {
                  name: 'gate',
                  type: 'if',
                  condition: 'x',
                  steps: [{ name: 'inner-step', type: 'http' }],
                  // no else branch → bypass lane node inside the group
                } as unknown as WorkflowYaml['steps'][number],
              ],
            } as unknown as WorkflowYaml['steps'][number],
            { name: 'after', type: 'http' } as unknown as WorkflowYaml['steps'][number],
          ] as unknown as WorkflowYaml['steps'],
        })
      );

      // The top-level list must be empty — the bypass node belongs to the group.
      expect(r.bypassLaneNodes).toHaveLength(0);

      // The foreach group holds two bypass nodes: the else-bypass and the virtual gate-join.
      const group = r.foreachGroups.find((g) => g.id === 'loop');
      expect(group).toBeDefined();
      expect(group!.bypassLaneNodes).toHaveLength(2);

      // All node ids across top-level and group bypass nodes are unique.
      const allBypassIds = [
        ...r.bypassLaneNodes.map((n) => n.id),
        ...r.foreachGroups.flatMap((g) => g.bypassLaneNodes.map((n) => n.id)),
      ];
      expect(allBypassIds).toHaveLength(new Set(allBypassIds).size);
    });
  });
});

// ─── fallback lane ────────────────────────────────────────────────────────────
describe('transformWorkflowToGraph — fallback lane', () => {
  it('emits fallback nodes and a failure edge for a mid-sequence step with on-failure.fallback', () => {
    // Three-step workflow: start → risky (has fallback: notify-oncall) → finish
    // The fallback node must appear in the graph and a failure edge must exist.
    // A single-owner fixture hides the zigzag (nothing sits above the owner to be
    // dragged), so the mid-sequence placement is load-bearing for the dagre defect.
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          { name: 'start', type: 'http' },
          {
            name: 'risky',
            type: 'http',
            'on-failure': { fallback: [{ name: 'notify-oncall', type: 'http' }] },
          },
          { name: 'finish', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    // Fallback node must be present.
    expect(r.nodes.map((n) => n.id)).toContain('notify-oncall');

    // A failure edge from the owner to the fallback head must exist.
    expect(r.edges.some((e) => (e as { isFailure?: boolean }).isFailure === true)).toBe(true);

    // The failure edge must originate from the owner node ('risky') and point to
    // the fallback head ('notify-oncall').
    const failureEdge = r.edges.find((e) => (e as { isFailure?: boolean }).isFailure === true);
    expect(failureEdge?.source).toBe('risky');
    expect(failureEdge?.target).toBe('notify-oncall');

    // Shape 1 (no continue) — fallback leaf must NOT fan in to 'finish'.
    // 'finish' is reached only from 'risky' via the normal spine.
    const finishEdges = r.edges.filter((e) => e.target === 'finish');
    const finishSources = finishEdges.map((e) => e.source);
    expect(finishSources).not.toContain('notify-oncall');
  });

  it('nested fallback: fallbackOf is the innermost owner, not overwritten by outer recursion', () => {
    // Before the fix, the outer loop re-stamped fallbackOf = outerOwnerId on all
    // inner.nodes, clobbering the inner recursion's fallbackOf = innerOwnerId.
    // After the fix: if (d.fallbackOf === undefined) d.fallbackOf = id — innermost wins.
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'outer-owner',
            type: 'http',
            'on-failure': {
              fallback: [
                {
                  name: 'inner-owner',
                  type: 'http',
                  'on-failure': {
                    fallback: [{ name: 'inner-lane-step', type: 'http' }],
                  },
                },
              ],
            },
          },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    const innerLaneStep = r.nodes.find((n) => n.id === 'inner-lane-step');
    expect(innerLaneStep).toBeDefined();
    // The inner-lane-step's fallbackOf must be 'inner-owner', not 'outer-owner'.
    const data = innerLaneStep!.data as Record<string, unknown>;
    expect(data.fallbackOf).toBe('inner-owner');

    // The inner-owner itself must have fallbackOf = 'outer-owner'.
    const innerOwner = r.nodes.find((n) => n.id === 'inner-owner');
    expect(innerOwner).toBeDefined();
    const innerOwnerData = innerOwner!.data as Record<string, unknown>;
    expect(innerOwnerData.fallbackOf).toBe('outer-owner');
  });

  it('edge order: all structural edges precede all failure edges within the same graph', () => {
    // The packing pass reads declaration order from the graph edge list.
    // Failure edges must come after all structural edges in the same graph
    // boundary — otherwise the packing sees [failure, spine] and places the
    // lane on the wrong side.
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'outer-owner',
            type: 'http',
            'on-failure': {
              fallback: [
                {
                  name: 'inner-owner',
                  type: 'http',
                  'on-failure': {
                    fallback: [{ name: 'inner-lane-step', type: 'http' }],
                  },
                },
              ],
            },
          },
          { name: 'final-step', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    const edges = r.edges;
    const isFailureEdge = (e: (typeof edges)[number]) =>
      (e as { isFailure?: boolean }).isFailure === true;

    // Find the index of the first failure edge.
    const firstFailureIdx = edges.findIndex(isFailureEdge);
    expect(firstFailureIdx).toBeGreaterThanOrEqual(0);

    // All edges before the first failure edge must be structural.
    for (let i = 0; i < firstFailureIdx; i++) {
      expect(isFailureEdge(edges[i])).toBe(false);
    }

    // All failure edges must come after all structural edges.
    // i.e., once we see a structural edge after a failure edge, that's a bug.
    let seenFailure = false;
    for (const e of edges) {
      if (isFailureEdge(e)) {
        seenFailure = true;
      } else if (seenFailure) {
        // Structural edge after a failure edge — violation.
        fail(
          `Structural edge ${e.source} → ${e.target} appears after a failure edge in the outer graph`
        );
      }
    }
  });

  it('bypass node from unbalanced if-inside-fallback is claimed into the fallback lane', () => {
    // Regression for the bug where bypassLaneNodes produced by an if-without-else
    // inside on-failure.fallback were never added to FallbackLane.nodes.
    // layoutGraphWithLanes uses lane.nodes to partition the dagre graph — bypass
    // nodes left out of any lane were classified as spine nodes, making the
    // gate→bypass edge a boundary edge with points:[].
    const r = transformWorkflowToGraph(
      minimal({
        steps: [
          {
            name: 'risky',
            type: 'http',
            'on-failure': {
              fallback: [
                {
                  // Unbalanced if: only the `steps` (then) branch, no `else`.
                  // This synthesizes a `risky-if-else-bypass` bypass node.
                  name: 'risky-if',
                  type: 'if',
                  condition: 'true == true',
                  steps: [{ name: 'notify', type: 'http' }],
                },
              ],
            },
          },
          { name: 'finish', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );

    // A bypass node must have been synthesized for the else branch.
    expect(r.bypassLaneNodes.length).toBeGreaterThan(0);
    const bypassId = r.bypassLaneNodes.find((n) => n.id.includes('else-bypass'))?.id;
    expect(bypassId).toBeDefined();

    // The bypass node must be in the fallback lane's node set — not a spine node.
    const fallbackLane = r.fallbackLanes.find((l) => l.owner === 'risky');
    expect(fallbackLane).toBeDefined();
    expect(fallbackLane!.nodes).toContain(bypassId!);

    // It must NOT appear in the top-level bypassLaneNodes once it is claimed
    // into the lane (the bypass was created inside the lane's transformInternal
    // call and hoisted to the top-level bypassLaneNodes list — the claim only
    // affects laneNodes, it does not remove the node from bypassLaneNodes).
    // This assertion just documents the expected top-level plumbing.
    expect(r.bypassLaneNodes.some((n) => n.id === bypassId)).toBe(true);
  });
});

describe('transformWorkflowToGraph — structure', () => {
  const transform = (steps: unknown) =>
    transformWorkflowToGraph(minimal({ steps: steps as WorkflowYaml['steps'] }));

  const step = (id: string, extra: Record<string, unknown> = {}) => ({
    kind: 'step',
    id,
    lanes: [],
    ...extra,
  });

  it('is empty for an undefined workflow', () => {
    expect(transformWorkflowToGraph(undefined).structure).toEqual({ triggers: [], items: [] });
  });

  it('lists triggers and plain steps in declaration order', () => {
    const r = transformWorkflowToGraph(
      minimal({
        triggers: [
          { type: 'manual', enabled: true },
          { type: 'scheduled', enabled: true, with: { every: '1h' } },
        ] as unknown as WorkflowYaml['triggers'],
        steps: [
          { name: 'first', type: 'http' },
          { name: 'second', type: 'http' },
        ] as unknown as WorkflowYaml['steps'],
      })
    );
    expect(r.structure).toEqual({
      triggers: ['manual', 'scheduled'],
      items: [step('first'), step('second')],
    });
  });

  it('models an if/else as a fork followed by its join', () => {
    const r = transform([
      {
        name: 'gate',
        type: 'if',
        condition: 'x',
        steps: [{ name: 't1', type: 'http' }],
        else: [{ name: 'e1', type: 'http' }],
      },
      { name: 'after', type: 'http' },
    ]);
    expect(r.structure?.items).toEqual([
      {
        kind: 'fork',
        id: 'gate',
        branches: [
          { head: 't1', items: [step('t1')], label: 'true' },
          { head: 'e1', items: [step('e1')], label: 'false' },
        ],
        lanes: [],
      },
      step('gate-join'),
      step('after'),
    ]);
  });

  it('gives a missing else branch the bypass lane as its head', () => {
    const r = transform([
      { name: 'gate', type: 'if', condition: 'x', steps: [{ name: 't1', type: 'http' }] },
    ]);
    const [bypass] = r.bypassLaneNodes;
    expect(r.structure?.items).toEqual([
      {
        kind: 'fork',
        id: 'gate',
        branches: [
          { head: 't1', items: [step('t1')], label: 'true' },
          { head: bypass.id, items: [], label: 'false' },
        ],
        lanes: [],
      },
      step('gate-join'),
    ]);
  });

  it('gives an if with two empty branches a bypass lane for each', () => {
    const r = transform([{ name: 'gate', type: 'if', condition: 'x', steps: [], else: [] }]);
    const [thenLane, elseLane] = r.bypassLaneNodes;
    expect(r.structure?.items).toEqual([
      {
        kind: 'fork',
        id: 'gate',
        branches: [
          { head: thenLane.id, items: [], label: 'true' },
          { head: elseLane.id, items: [], label: 'false' },
        ],
        lanes: [],
      },
      step('gate-join'),
    ]);
  });

  it('keeps an empty switch case as a labelled bypass lane, in declaration order', () => {
    const r = transform([
      {
        name: 'sw',
        type: 'switch',
        expression: 'v',
        cases: [
          { match: 'a', steps: [{ name: 'on_a', type: 'http' }] },
          { match: 'b', steps: [] },
        ],
      },
      { name: 'after', type: 'http' },
    ]);
    const [emptyCase, defaultLane] = r.bypassLaneNodes;
    expect(r.structure?.items).toEqual([
      {
        kind: 'fork',
        id: 'sw',
        branches: [
          { head: 'on-a', items: [step('on-a')], label: 'a' },
          { head: emptyCase.id, items: [], label: 'b' },
          { head: defaultLane.id, items: [], label: 'default' },
        ],
        lanes: [],
      },
      step('sw-join'),
      step('after'),
    ]);
    expect(r.edges).toContainEqual(
      expect.objectContaining({
        source: 'sw',
        target: emptyCase.id,
        label: 'b',
        branchType: 'switch',
      })
    );
    expect(r.edges.filter((e) => e.target === 'sw-join').map((e) => e.source)).toEqual(
      expect.arrayContaining(['on-a', emptyCase.id, defaultLane.id])
    );
    expect(r.edges.filter((e) => e.target === 'after').map((e) => e.source)).toEqual(['sw-join']);
  });

  it('keeps an empty parallel branch as a lane when another branch has steps', () => {
    const r = transform([
      {
        name: 'par',
        type: 'parallel',
        branches: [
          { name: 'a', steps: [{ name: 'a1', type: 'http' }] },
          { name: 'b', steps: [] },
        ],
      },
      { name: 'after', type: 'http' },
    ]);
    const [bypass] = r.bypassLaneNodes;
    expect(r.structure?.items[0]).toEqual({
      kind: 'fork',
      id: 'par',
      branches: [
        { head: 'a1', items: [step('a1')], label: 'a' },
        { head: bypass.id, items: [], label: 'b' },
      ],
      lanes: [],
    });
    expect(r.edges).toContainEqual(
      expect.objectContaining({ source: 'par', target: bypass.id, label: 'b', branchIndex: 1 })
    );
    expect(r.edges.filter((e) => e.target === 'par-join').map((e) => e.source)).toEqual(
      expect.arrayContaining(['a1', bypass.id])
    );
    expect(r.edges.filter((e) => e.target === 'after').map((e) => e.source)).toEqual(['par-join']);
  });

  it('gives a parallel whose branches are all empty a bypass lane for each', () => {
    const r = transform([
      {
        name: 'par',
        type: 'parallel',
        branches: [
          { name: 'a', steps: [] },
          { name: 'b', steps: [] },
        ],
      },
    ]);
    const [laneA, laneB] = r.bypassLaneNodes;
    expect(r.structure?.items).toEqual([
      {
        kind: 'fork',
        id: 'par',
        branches: [
          { head: laneA.id, items: [], label: 'a' },
          { head: laneB.id, items: [], label: 'b' },
        ],
        lanes: [],
      },
      step('par-join'),
    ]);
  });

  it('models a foreach as a container holding its own body', () => {
    const r = transform([
      {
        name: 'loop',
        type: 'foreach',
        foreach: 'items',
        steps: [
          { name: 'i1', type: 'http' },
          {
            name: 'inner_gate',
            type: 'if',
            condition: 'x',
            steps: [{ name: 'i2', type: 'http' }],
            else: [{ name: 'i3', type: 'http' }],
          },
        ],
      },
      { name: 'after', type: 'http' },
    ]);
    expect(r.structure?.items).toEqual([
      {
        kind: 'container',
        id: 'loop',
        body: [
          step('i1'),
          {
            kind: 'fork',
            id: 'inner-gate',
            branches: [
              { head: 'i2', items: [step('i2')], label: 'true' },
              { head: 'i3', items: [step('i3')], label: 'false' },
            ],
            lanes: [],
          },
          step('inner-gate-join'),
        ],
        lanes: [],
      },
      step('after'),
    ]);
  });

  it('lists a fallback lane on its owner and records whether it rejoins', () => {
    const lane = (extra: Record<string, unknown>) =>
      transform([
        {
          name: 'risky',
          type: 'http',
          'on-failure': {
            fallback: [
              { name: 'f1', type: 'http' },
              { name: 'f2', type: 'http' },
            ],
            ...extra,
          },
        },
        { name: 'after', type: 'http' },
      ]).structure?.items[0];

    expect(lane({})).toEqual(
      step('risky', { lanes: [{ head: 'f1', items: [step('f1'), step('f2')], rejoins: false }] })
    );
    expect(lane({ continue: true })).toEqual(
      step('risky', { lanes: [{ head: 'f1', items: [step('f1'), step('f2')], rejoins: true }] })
    );
  });

  it('places every node exactly once', () => {
    const r = transform([
      { name: 'a', type: 'http' },
      {
        name: 'gate',
        type: 'if',
        condition: 'x',
        steps: [
          {
            name: 'loop',
            type: 'foreach',
            foreach: 'items',
            steps: [
              {
                name: 'sw',
                type: 'switch',
                expression: 'v',
                cases: [
                  { match: 'a', steps: [{ name: 'on_a', type: 'http' }] },
                  { match: 'b', steps: [] },
                ],
              },
            ],
          },
        ],
        'on-failure': { fallback: [{ name: 'recover', type: 'http' }], continue: true },
      },
      { name: 'last', type: 'http' },
    ]);

    const ids: string[] = [];
    const collect = (items: StructureSequence): void => {
      for (const item of items) {
        ids.push(item.id);
        if (item.kind === 'fork') {
          for (const branch of item.branches) {
            if (branch.items.length === 0) ids.push(branch.head);
            collect(branch.items);
          }
        }
        if (item.kind === 'container') collect(item.body);
        for (const lane of item.lanes) collect(lane.items);
      }
    };
    collect(r.structure?.items ?? []);

    const expected = [
      ...r.nodes.filter((n) => n.type !== 'trigger').map((n) => n.id),
      ...r.bypassLaneNodes.map((n) => n.id),
      ...r.foreachGroups.flatMap((g) => [
        ...g.innerNodes.map((n) => n.id),
        ...g.bypassLaneNodes.map((n) => n.id),
      ]),
    ];
    expect([...ids].sort()).toEqual([...expected].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('transformWorkflowToGraph — sections', () => {
  const transform = (steps: unknown) =>
    transformWorkflowToGraph(minimal({ steps: steps as WorkflowYaml['steps'] }));

  const http = (name: string) => ({ name, type: 'http' });

  it('renders a section as a group container holding its steps', () => {
    const r = transform([
      http('before'),
      { name: 'middle', type: 'section', title: 'Middle', steps: [http('a'), http('b')] },
      http('after'),
    ]);

    expect(r.foreachGroups.map((g) => g.id)).toEqual(['middle']);
    expect(r.foreachGroups[0].innerNodes.map((n) => n.data.label)).toEqual(['a', 'b']);
    expect(r.nodes.find((n) => n.id === 'middle')).toMatchObject({
      type: 'foreachGroup',
      data: { stepType: 'section' },
    });
    expect(r.nodeRefs.middle).toEqual({ kind: 'step', stepName: 'middle' });
    // One edge in and one out, none across the boundary.
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'before', target: 'middle' }));
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'middle', target: 'after' }));
    expect(r.edges.filter((e) => e.source === 'middle' || e.target === 'a')).toHaveLength(1);
  });

  it.each([
    ['with `steps: []`', { name: 'later', type: 'section', steps: [] }],
    ['without `steps`', { name: 'later', type: 'section' }],
  ])('renders an empty section %s as an empty container', (_label, section) => {
    const r = transform([http('before'), section, http('after')]);

    expect(r.foreachGroups).toEqual([
      expect.objectContaining({ id: 'later', innerNodes: [], innerEdges: [] }),
    ]);
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'before', target: 'later' }));
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'later', target: 'after' }));
  });

  it('keeps a section inside an if branch, next to a sibling section', () => {
    const r = transform([
      {
        name: 'gate',
        type: 'if',
        condition: 'x',
        steps: [http('ok')],
        else: [
          { name: 'record', type: 'section', steps: [http('r1')] },
          { name: 'notify', type: 'section', steps: [http('n1')] },
        ],
      },
    ]);

    expect(r.foreachGroups.map((g) => g.id).sort()).toEqual(['notify', 'record']);
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'record', target: 'notify' }));
    expect(r.edges).toContainEqual(expect.objectContaining({ source: 'gate', target: 'record' }));
  });

  describe('when collapsed', () => {
    const collapsed = (steps: unknown, names: string[]) =>
      transformWorkflowToGraph(minimal({ steps: steps as WorkflowYaml['steps'] }), undefined, {
        collapsedSections: new Set(names),
      });

    it('renders the section as one step node with no body, and drops its members', () => {
      const r = collapsed(
        [
          http('before'),
          { name: 'middle', type: 'section', steps: [http('a'), http('b')] },
          http('after'),
        ],
        ['middle']
      );

      expect(r.foreachGroups).toEqual([]);
      expect(r.nodes.filter((n) => n.type !== 'trigger').map((n) => n.id)).toEqual([
        'before',
        'middle',
        'after',
      ]);
      expect(r.nodes.find((n) => n.id === 'middle')).toMatchObject({
        type: 'step',
        style: { width: 300, height: 64 },
        data: { stepType: 'section', section: { memberStepNames: ['a', 'b'] } },
      });
      // Members get no node refs, so they get no ports or selection either.
      expect(Object.keys(r.nodeRefs).sort()).toEqual(['after', 'before', 'manual', 'middle']);
      expect(r.nodeRefs.middle).toEqual({ kind: 'step', stepName: 'middle' });
      expect(r.edges.map((e) => `${e.source}>${e.target}`)).toEqual([
        'manual>before',
        'before>middle',
        'middle>after',
      ]);
      expect(r.structure?.items).toEqual([
        { kind: 'step', id: 'before', lanes: [] },
        { kind: 'step', id: 'middle', lanes: [] },
        { kind: 'step', id: 'after', lanes: [] },
      ]);
    });

    describe('size', () => {
      const collapsedNode = (section: Record<string, unknown>) =>
        collapsed([{ name: 'box', type: 'section', ...section }], ['box']).nodes.find(
          (n) => n.id === 'box'
        );

      it('is a little taller than a step, the same width so lanes do not widen', () => {
        expect(collapsedNode({ steps: [http('a')] })?.style).toEqual({ width: 300, height: 64 });
        expect(collapsedNode({})?.style).toEqual({ width: 300, height: 64 });
      });

      it('has room for the description when there is one', () => {
        expect(collapsedNode({ description: 'What this part does' })?.style).toEqual({
          width: 300,
          height: 104,
        });
      });

      it.each([[''], ['   '], [undefined], [42]])(
        'does not reserve room for a description that is %p',
        (description) => {
          expect(collapsedNode({ description })?.style.height).toBe(64);
        }
      );

      it('does not change what a plain step measures', () => {
        const r = collapsed([http('plain')], []);

        expect(r.nodes.find((n) => n.id === 'plain')?.style).toEqual({ width: 300, height: 52 });
      });
    });

    it('lists every descendant step as a member, including loop bodies and fallbacks', () => {
      const r = collapsed(
        [
          {
            name: 'group',
            type: 'section',
            steps: [
              { name: 'loop', type: 'foreach', foreach: 'items', steps: [http('in_loop')] },
              { ...http('risky'), 'on-failure': { fallback: [http('recover')] } },
            ],
          },
        ],
        ['group']
      );

      expect(r.nodes.find((n) => n.id === 'group')).toMatchObject({
        data: {
          section: { memberStepNames: ['loop', 'in_loop', 'risky', 'recover'] },
        },
      });
      expect(r.foreachGroups).toEqual([]);
    });

    it('collapses an empty section to a node with no members', () => {
      const r = collapsed([{ name: 'later', type: 'section' }], ['later']);

      expect(r.nodes.find((n) => n.id === 'later')).toMatchObject({
        type: 'step',
        data: { section: { memberStepNames: [] } },
      });
    });

    it('collapses only the named sections, and only sections', () => {
      const r = collapsed(
        [
          { name: 'one', type: 'section', steps: [http('a')] },
          { name: 'two', type: 'section', steps: [http('b')] },
          { name: 'loop', type: 'foreach', foreach: 'items', steps: [http('c')] },
        ],
        ['one', 'loop']
      );

      expect(r.foreachGroups.map((g) => g.id).sort()).toEqual(['loop', 'two']);
      expect(r.nodes.find((n) => n.id === 'one')).toMatchObject({ type: 'step' });
    });

    it('collapses a section inside an if branch, next to an expanded sibling', () => {
      const r = collapsed(
        [
          {
            name: 'gate',
            type: 'if',
            condition: 'x',
            steps: [http('ok')],
            else: [
              { name: 'record', type: 'section', steps: [http('r1')] },
              { name: 'notify', type: 'section', steps: [http('n1')] },
            ],
          },
        ],
        ['record']
      );

      expect(r.foreachGroups.map((g) => g.id)).toEqual(['notify']);
      expect(r.edges).toContainEqual(
        expect.objectContaining({ source: 'record', target: 'notify' })
      );
      expect(r.nodes.map((n) => n.id)).toContain('record');
    });

    it('is the same graph as expanded when nothing is collapsed', () => {
      const steps = [{ name: 'middle', type: 'section', steps: [http('a')] }, http('after')];

      expect(collapsed(steps, [])).toEqual(transform(steps));
    });
  });

  it('models a section as a container in the structure', () => {
    const r = transform([{ name: 'middle', type: 'section', steps: [http('a')] }, http('after')]);

    expect(r.structure?.items).toEqual([
      {
        kind: 'container',
        id: 'middle',
        body: [{ kind: 'step', id: 'a', lanes: [] }],
        lanes: [],
      },
      { kind: 'step', id: 'after', lanes: [] },
    ]);
  });
});
