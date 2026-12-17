/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { euiPaletteColorBlind } from '@elastic/eui';
import { KbnPalette } from '../../constants';
import { getPalettes } from '..';
import { elastic10Palette, LEGACY_VIS_PALETTE_SIZE } from '../legacy/categorical/elastic_10';
import { elasticLineOptimizedLegacyPalette } from '../legacy/categorical/elastic_line_optimized';
import { visPaletteSize } from './elastic';
import { swapColorPairs, reorderDarkFirst, elasticLinesPalette } from './elastic_lines';

const BASE = euiPaletteColorBlind({ rotations: 1, extended: true });

describe('swapColorPairs', () => {
  it('swaps red (index 6) with yellow (index 8) and their light variants', () => {
    const result = swapColorPairs(BASE, visPaletteSize);
    expect(result[6]).toBe(BASE[8]); // yellow dark moved to red position
    expect(result[8]).toBe(BASE[6]); // red dark moved to yellow position
    expect(result[7]).toBe(BASE[9]); // yellow light moved to red-light position
    expect(result[9]).toBe(BASE[7]); // red light moved to yellow-light position
  });

  it('leaves non-swapped indices unchanged', () => {
    const result = swapColorPairs(BASE, visPaletteSize);
    expect(result.slice(0, 6)).toEqual(BASE.slice(0, 6));
    expect(result.slice(10)).toEqual(BASE.slice(10));
  });

  it('applies swaps per group in multi-rotation palettes', () => {
    const baseTwoRotations = euiPaletteColorBlind({ rotations: 2, extended: true });
    const result = swapColorPairs(baseTwoRotations, visPaletteSize);
    expect(result[6]).toBe(baseTwoRotations[8]);
    expect(result[visPaletteSize + 6]).toBe(baseTwoRotations[visPaletteSize + 8]);
  });
});

describe('reorderDarkFirst', () => {
  it('places all dark tones (even indices) before light tones (odd indices)', () => {
    const result = reorderDarkFirst(BASE, visPaletteSize);
    const dark = BASE.filter((_, i) => i % 2 === 0);
    const light = BASE.filter((_, i) => i % 2 !== 0);
    expect(result).toEqual([...dark, ...light]);
  });

  it('preserves relative order within dark and light groups', () => {
    const result = reorderDarkFirst(BASE, visPaletteSize);
    expect(result[0]).toBe(BASE[0]); // first dark
    expect(result[visPaletteSize / 2 - 1]).toBe(BASE[visPaletteSize - 2]); // last dark
    expect(result[visPaletteSize / 2]).toBe(BASE[1]); // first light
    expect(result[visPaletteSize - 1]).toBe(BASE[visPaletteSize - 1]); // last light
  });
});

describe('elasticLineOptimizedLegacyPalette', () => {
  it('keeps the 10 color order saved charts were created with', () => {
    const expectedOrder = [0, 2, 4, 8, 6, 1, 3, 5, 9, 7];
    expect(elasticLineOptimizedLegacyPalette.colors(LEGACY_VIS_PALETTE_SIZE)).toEqual(
      expectedOrder.map((i) => BASE[i])
    );
  });

  it('repeats the 10 base colors on each rotation', () => {
    const colors = elasticLineOptimizedLegacyPalette.colors();
    expect(colors).toHaveLength(LEGACY_VIS_PALETTE_SIZE * 3);
    expect(colors.slice(LEGACY_VIS_PALETTE_SIZE, LEGACY_VIS_PALETTE_SIZE * 2)).toEqual(
      colors.slice(0, LEGACY_VIS_PALETTE_SIZE)
    );
  });

  it('is not selectable for new charts and is aliased by elastic_lines_10', () => {
    expect(elasticLineOptimizedLegacyPalette.standalone).toBe(true);
    expect(elasticLineOptimizedLegacyPalette.legacy).toBe(true);
    expect(getPalettes(false).query(KbnPalette.ElasticLines10)?.id).toBe(
      KbnPalette.ElasticLineOptimizedLegacy
    );
  });
});

describe('elasticLinesPalette', () => {
  it('orders all vis colors dark tones first', () => {
    const expectedOrder = [0, 2, 4, 8, 6, 10, 1, 3, 5, 9, 7, 11];
    expect(elasticLinesPalette.colors(visPaletteSize)).toEqual(expectedOrder.map((i) => BASE[i]));
  });

  it('repeats the base colors on each rotation', () => {
    const colors = elasticLinesPalette.colors();
    expect(colors).toHaveLength(visPaletteSize * 3);
    expect(colors.slice(visPaletteSize, visPaletteSize * 2)).toEqual(
      colors.slice(0, visPaletteSize)
    );
  });

  it('is aliased by elastic_lines_12', () => {
    expect(getPalettes(false).query(KbnPalette.ElasticLines12)?.id).toBe(KbnPalette.ElasticLines);
  });
});

describe('elastic10Palette', () => {
  it('returns the original 10-color EUI palette with 3 rotations', () => {
    const expected = euiPaletteColorBlind({ rotations: 3, extended: false });
    expect(elastic10Palette.colors()).toEqual(expected);
    expect(elastic10Palette.colorCount).toBe(LEGACY_VIS_PALETTE_SIZE);
    expect(elastic10Palette.standalone).toBe(true);
    expect(elastic10Palette.legacy).toBe(true);
  });

  it('is queryable by id while elastic_12 aliases default', () => {
    const palettes = getPalettes(false);
    expect(palettes.query(KbnPalette.Elastic10)?.id).toBe(KbnPalette.Elastic10);
    expect(palettes.query(KbnPalette.Elastic12)?.id).toBe(KbnPalette.Default);
  });
});
