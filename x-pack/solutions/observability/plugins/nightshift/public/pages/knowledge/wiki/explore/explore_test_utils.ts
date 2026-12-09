/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeGraph, KnowledgeNode } from '../knowledge_graph';
import type { Ctx } from './explore_draw';

/**
 * A context that records what is drawn: how often each call is made, every arc's centre, the
 * alpha and colour of every fill, and every text. Enough to tell a blank canvas from a full one.
 */
export const fakeContext = () => {
  const calls: Record<string, number> = {};
  const texts: string[] = [];
  const arcs: Array<{ x: number; y: number; r: number }> = [];
  const fills: Array<{ alpha: number; style: unknown }> = [];
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
    createRadialGradient: () => ({ addColorStop: () => {} }),
  } as unknown as Ctx & Record<string, unknown>;
  const count = (name: string, extra?: (...args: unknown[]) => void) => {
    (ctx as Record<string, unknown>)[name] = (...args: unknown[]) => {
      calls[name] = (calls[name] ?? 0) + 1;
      extra?.(...args);
    };
  };
  for (const name of [
    'save',
    'restore',
    'setTransform',
    'clearRect',
    'beginPath',
    'closePath',
    'moveTo',
    'lineTo',
    'quadraticCurveTo',
    'stroke',
    'fillRect',
    'drawImage',
  ]) {
    count(name);
  }
  count('arc', (x, y, r) => arcs.push({ x: x as number, y: y as number, r: r as number }));
  count('fill', () => fills.push({ alpha: ctx.globalAlpha, style: ctx.fillStyle }));
  count('fillText', (text) => texts.push(String(text)));
  return { ctx: ctx as Ctx, calls, texts, arcs, fills };
};

const feedLike = (partial: Partial<KnowledgeNode> & Pick<KnowledgeNode, 'id' | 'kind'>) =>
  ({
    label: partial.id.split(':')[1] ?? partial.id,
    certainty: 'unconfirmed',
    cluster: 'unowned',
    investigations: 0,
    ...partial,
  }) as KnowledgeNode;

/**
 * A graph shaped like a real scan: `teams` teams, `services` services of which the first
 * `unowned` have no owner and the rest are spread over the teams, found by `sources`.
 */
export const realisticGraph = ({
  teams,
  services,
  unowned,
  sources,
}: {
  teams: number;
  services: number;
  unowned: number;
  sources: string[];
}): KnowledgeGraph => {
  const nodes: KnowledgeNode[] = [];
  for (let t = 0; t < teams; t++) {
    nodes.push(
      feedLike({
        id: `team:t${t}`,
        kind: 'team',
        label: `Team ${t}`,
        cluster: `team:t${t}`,
        sources: [sources[t % sources.length]],
      })
    );
  }
  for (let s = 0; s < services; s++) {
    const owner = teams > 0 && s >= unowned ? `team:t${s % teams}` : undefined;
    nodes.push(
      feedLike({
        id: `service:s${s}`,
        kind: 'service',
        label: `service-${s}`,
        cluster: owner ?? 'unowned',
        sources: s % 7 === 0 ? sources : [sources[s % sources.length]],
      })
    );
  }
  return {
    nodes,
    edges: [],
    byId: new Map(nodes.map((n) => [n.id, n])),
    neighbours: new Map(),
  };
};
