/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DOT_RUNS, getDiagram } from './get_started_diagram';
import { getLayout } from './get_started_diagram_layout';

const getNode = (diagram: ReturnType<typeof getDiagram>, id: string) =>
  diagram.nodes.find((node) => node.id === id);

const getDot = (diagram: ReturnType<typeof getDiagram>, id: string) =>
  diagram.edges.find((edge) => edge.id === id)?.data?.dot;

describe('getLayout', () => {
  it.each([
    ['wide: side by side at full size', 1000, false, 200],
    ['narrow: top-down, the two source boxes share the width', 400, true, 188],
    ['very narrow: top-down at the smallest box size, the picture shrinks', 200, true, 120],
  ])('%s', (_label, width, isTopDown, boxWidth) => {
    const layout = getLayout({ width, isMemoryEnabled: true });

    expect(layout.isTopDown).toBe(isTopDown);
    expect(layout.box.width).toBe(boxWidth);
  });
});

describe('getDiagram', () => {
  it.each([false, true])(
    'with memory (top-down: %s), both source dots move together, then one dot goes on',
    (isTopDown) => {
      const diagram = getDiagram({
        isMemoryEnabled: true,
        layout: getLayout({ width: isTopDown ? 400 : 1000, isMemoryEnabled: true }),
      });
      const memoryDot = getDot(diagram, 'memory-knowledge');
      const sourcesDot = getDot(diagram, 'sources-knowledge');
      const agentsDot = getDot(diagram, 'knowledge-agents');

      expect(memoryDot).toEqual(sourcesDot);
      expect(memoryDot?.startMs).toBe(0);
      expect(agentsDot?.startMs).toBe(memoryDot?.lengthMs);
      // The run ends with a pause, so the next run starts after the last dot arrived.
      expect(agentsDot!.startMs + agentsDot!.lengthMs).toBeLessThan(agentsDot!.periodMs);
      // After the dots stop, only the source dots wait, at the start of their edges.
      expect(sourcesDot?.restsAtStart).toBe(true);
      expect(agentsDot?.restsAtStart).toBe(false);
    }
  );

  it('top-down, puts both source boxes side by side above Knowledge documents', () => {
    const diagram = getDiagram({
      isMemoryEnabled: true,
      layout: getLayout({ width: 400, isMemoryEnabled: true }),
    });
    const memory = getNode(diagram, 'memory')!.position;
    const sources = getNode(diagram, 'sources')!.position;
    const knowledge = getNode(diagram, 'knowledge')!.position;

    expect(memory.y).toBe(sources.y);
    expect(memory.x).toBeLessThan(sources.x);
    expect(knowledge.y).toBeGreaterThan(sources.y);
  });

  it.each([
    [true, 1000],
    [true, 400],
    [true, 200],
    [false, 1000],
    [false, 400],
  ])(
    'stops the dots within 5 seconds, as WCAG asks for moving content (memory: %s, width: %s)',
    (isMemoryEnabled, width) => {
      const diagram = getDiagram({
        isMemoryEnabled,
        layout: getLayout({ width, isMemoryEnabled }),
      });
      const periodMs = diagram.edges[0].data?.dot.periodMs ?? Infinity;

      expect(DOT_RUNS * periodMs).toBeLessThanOrEqual(5000);
    }
  );

  it('without memory, has no memory box and no Dreaming edge', () => {
    const diagram = getDiagram({
      isMemoryEnabled: false,
      layout: getLayout({ width: 1000, isMemoryEnabled: false }),
    });

    expect(diagram.nodes.map(({ id }) => id)).toEqual(['sources', 'knowledge', 'agents']);
    expect(diagram.edges.map(({ id }) => id)).toEqual(['sources-knowledge', 'knowledge-agents']);
  });
});
