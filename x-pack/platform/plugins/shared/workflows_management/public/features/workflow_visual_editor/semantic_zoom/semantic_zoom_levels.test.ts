/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SemanticLevel } from './apply_semantic_clusters';
import { getSemanticLevel, LEVEL_ZOOM_SCALE } from './semantic_zoom_levels';

describe('getSemanticLevel', () => {
  // Cards are readable down to zoom 0.75 (a 9px title). A level is entered 10% under its zoom.
  it('stays at level 0 while step cards are readable', () => {
    expect(getSemanticLevel(0, 1)).toBe(0);
    expect(getSemanticLevel(0, 0.7)).toBe(0);
  });

  it('folds steps just before their titles become unreadable', () => {
    expect(getSemanticLevel(0, 0.67)).toBe(1);
    expect(getSemanticLevel(0, 0.4)).toBe(2);
    expect(getSemanticLevel(1, 0.4)).toBe(2);
  });

  it('does not flip at a boundary: entering and leaving a level are 20% apart', () => {
    expect(getSemanticLevel(0, 0.75 * 0.95)).toBe(0);
    expect(getSemanticLevel(1, 0.75 * 1.05)).toBe(1);
    expect(getSemanticLevel(1, 0.75 * 1.15)).toBe(0);
  });

  it('never skips a level when the zoom moves in small steps, in either direction', () => {
    let level: SemanticLevel = 0;
    const seen: SemanticLevel[] = [level];
    for (let zoom = 1.5; zoom > 0.05; zoom *= 0.98) {
      const next = getSemanticLevel(level, zoom);
      expect(next - level).toBeLessThanOrEqual(1);
      level = next;
      seen.push(level);
    }
    expect(level).toBe(2);
    for (let zoom = 0.05; zoom < 1.5; zoom *= 1.02) {
      const next = getSemanticLevel(level, zoom);
      expect(level - next).toBeLessThanOrEqual(1);
      level = next;
    }
    expect(level).toBe(0);
    expect(new Set(seen)).toEqual(new Set([0, 1, 2]));
  });

  describe('LEVEL_ZOOM_SCALE', () => {
    it('is 1 for the unfolded graph and grows with each coarser level', () => {
      expect(LEVEL_ZOOM_SCALE[0]).toBe(1);
      expect(LEVEL_ZOOM_SCALE[1]).toBeGreaterThan(1);
      expect(LEVEL_ZOOM_SCALE[2]).toBeGreaterThan(LEVEL_ZOOM_SCALE[1]);
    });

    it.each([1, 2] as const)(
      'shows level %i at about its natural size the moment it is entered',
      (target) => {
        let level: SemanticLevel = 0;
        let zoomWhenEntered = 0;
        for (let zoom = 1.5; zoom > 0.05 && level < target; zoom *= 0.99) {
          // The graph reports the zoom with the level's scale taken out.
          const next = getSemanticLevel(level, zoom / LEVEL_ZOOM_SCALE[level]);
          if (next !== level) zoomWhenEntered = zoom;
          level = next;
        }
        // A fold raises the zoom by the ratio of the scales; read that way, it lands near 1.
        const before: SemanticLevel = target === 1 ? 0 : 1;
        const shown = (zoomWhenEntered / LEVEL_ZOOM_SCALE[before]) * LEVEL_ZOOM_SCALE[target];
        expect(shown).toBeGreaterThan(0.9);
        expect(shown).toBeLessThan(1.15);
      }
    );
  });

  it('can jump several levels in one zoom', () => {
    expect(getSemanticLevel(2, 1)).toBe(0);
    expect(getSemanticLevel(0, 0.1)).toBe(2);
  });
});
