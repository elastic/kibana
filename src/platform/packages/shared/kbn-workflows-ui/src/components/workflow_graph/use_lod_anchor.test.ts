/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  type AnchorCandidate,
  computeAnchoredViewport,
  findRepresentativeId,
  getAnchorStepName,
  getCompensatedZoom,
} from './use_lod_anchor';

const step = (id: string, stepName: string): AnchorCandidate => ({
  id,
  stepName,
  memberStepNames: [],
});
const card = (id: string, memberStepNames: string[]): AnchorCandidate => ({
  id,
  stepName: id,
  memberStepNames,
});

describe('findRepresentativeId', () => {
  it('finds the step itself when it is still shown', () => {
    expect(findRepresentativeId([step('n1', 'a'), step('n2', 'b')], 'b')).toBe('n2');
  });

  it('finds the collapsed card that hides the step', () => {
    expect(findRepresentativeId([step('n1', 'a'), card('c1', ['b', 'c'])], 'c')).toBe('c1');
  });

  it('returns undefined when nothing stands for the step', () => {
    expect(findRepresentativeId([step('n1', 'a')], 'zzz')).toBeUndefined();
  });
});

describe('getAnchorStepName', () => {
  it('uses the first hidden step for a card, and the step for a plain node', () => {
    expect(getAnchorStepName(card('c1', ['b', 'c']))).toBe('b');
    expect(getAnchorStepName(step('n1', 'a'))).toBe('a');
  });
});

describe('getCompensatedZoom', () => {
  const limits = { minZoom: 0.1, maxZoom: 2 };

  it('raises the zoom by the ratio of the scales when folding to a coarser level', () => {
    expect(getCompensatedZoom({ zoom: 0.4, fromScale: 1, toScale: 2, ...limits })).toBeCloseTo(0.8);
    expect(getCompensatedZoom({ zoom: 0.8, fromScale: 2, toScale: 4, ...limits })).toBeCloseTo(1.6);
  });

  it('lowers the zoom by the same ratio when unfolding to a finer level', () => {
    expect(getCompensatedZoom({ zoom: 0.8, fromScale: 2, toScale: 1, ...limits })).toBeCloseTo(0.4);
  });

  it('leaves the zoom alone when the scale does not change', () => {
    expect(getCompensatedZoom({ zoom: 0.9, fromScale: 1, toScale: 1, ...limits })).toBe(0.9);
  });

  it('stays inside the canvas zoom range', () => {
    expect(getCompensatedZoom({ zoom: 1.5, fromScale: 1, toScale: 4, ...limits })).toBe(2);
    expect(getCompensatedZoom({ zoom: 0.2, fromScale: 4, toScale: 1, ...limits })).toBe(0.1);
  });
});

describe('computeAnchoredViewport', () => {
  it('puts the centre back at its screen offset from the middle', () => {
    const viewport = computeAnchoredViewport({
      center: { x: 500, y: 300 },
      offset: { x: 40, y: -20 },
      size: { width: 800, height: 600 },
      zoom: 0.5,
    });
    // The point lands at the middle (400, 300) plus the offset.
    expect(500 * viewport.zoom + viewport.x).toBe(440);
    expect(300 * viewport.zoom + viewport.y).toBe(280);
    expect(viewport.zoom).toBe(0.5);
  });
});
