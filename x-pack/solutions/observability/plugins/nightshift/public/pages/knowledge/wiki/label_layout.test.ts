/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MIN_LABEL_ZOOM,
  visibleEdgeLabels,
  visibleLabels,
  type LabelCandidate,
} from './label_layout';

const label = (id: string, x: number, y: number, extra: Partial<LabelCandidate> = {}) => ({
  id,
  x,
  y,
  text: id,
  fontPx: 12,
  priority: 1,
  ...extra,
});

describe('visibleLabels', () => {
  it('draws nothing below the zoom threshold, except what is forced', () => {
    const zoom = MIN_LABEL_ZOOM - 0.1;
    const shown = visibleLabels([label('a', 0, 0), label('b', 500, 0, { force: true })], zoom);
    expect([...shown]).toEqual(['b']);
  });

  it('draws labels that do not touch', () => {
    expect(visibleLabels([label('alpha', 0, 0), label('beta', 300, 0)], 1)).toEqual(
      new Set(['alpha', 'beta'])
    );
  });

  it('skips a label that overlaps an already placed larger one', () => {
    const shown = visibleLabels(
      [label('small', 10, 0, { priority: 1 }), label('large', 0, 0, { priority: 5 })],
      1
    );
    expect(shown).toEqual(new Set(['large']));
  });

  it('a forced label is always placed, and the ones it covers give way', () => {
    const shown = visibleLabels(
      [label('big', 0, 0, { priority: 9 }), label('picked', 5, 0, { priority: 0, force: true })],
      1
    );
    expect(shown).toEqual(new Set(['picked']));
  });
});

describe('visibleEdgeLabels', () => {
  const edge = (id: string, x: number, lit = false) => ({
    id,
    x,
    y: 0,
    text: 'mentioned in the text',
    fontPx: 10,
    lit,
  });

  it('shows no edge label at the usual zoom unless the edge touches the hovered or selected node', () => {
    const shown = visibleEdgeLabels([edge('a', 0), edge('b', 500), edge('c', 1000, true)], 0.8);
    expect([...shown]).toEqual(['c']);
  });

  it('shows labels that fit once zoomed in, never ones that collide, and lit ones first', () => {
    const shown = visibleEdgeLabels([edge('a', 0), edge('b', 10, true), edge('c', 600)], 2);
    expect(shown.has('b')).toBe(true);
    expect(shown.has('a')).toBe(false);
    expect(shown.has('c')).toBe(true);
  });
});
