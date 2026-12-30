/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildPalettes } from './palettes';
import { euiPaletteColorBlind, euiPaletteColorBlindBehindText } from '@elastic/eui';

describe.each([
  ['palettes', false, buildPalettes({ name: 'borealis', darkMode: false })],
  ['legacyPalettes', true, buildPalettes({ name: 'amsterdam', darkMode: false })],
])('%s', (_, legacy, palettes) => {
  describe('default palette', () => {
    describe('syncColors: false', () => {
      it('should return different colors based on behind text flag', () => {
        const palette = palettes.default;

        const color1 = palette.getCategoricalColor([
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 5,
          },
        ]);
        const color2 = palette.getCategoricalColor(
          [
            {
              name: 'abc',
              rankAtDepth: 0,
              totalSeriesAtDepth: 5,
            },
          ],
          {
            behindText: true,
          }
        );
        if (legacy) {
          expect(color1).not.toEqual(color2);
        } else {
          // no behind text coloring in new palettes
          expect(color1).toEqual(color2);
        }
      });

      it('should return different colors based on rank at current series', () => {
        const palette = palettes.default;

        const color1 = palette.getCategoricalColor([
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 5,
          },
        ]);
        const color2 = palette.getCategoricalColor([
          {
            name: 'abc',
            rankAtDepth: 1,
            totalSeriesAtDepth: 5,
          },
        ]);
        expect(color1).not.toEqual(color2);
      });

      it('should return the same color for different positions on outer series layers', () => {
        const palette = palettes.default;

        const color1 = palette.getCategoricalColor([
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 5,
          },
          {
            name: 'def',
            rankAtDepth: 0,
            totalSeriesAtDepth: 2,
          },
        ]);
        const color2 = palette.getCategoricalColor([
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 5,
          },
          {
            name: 'ghj',
            rankAtDepth: 1,
            totalSeriesAtDepth: 1,
          },
        ]);
        expect(color1).toEqual(color2);
      });
    });

    describe('syncColors: true', () => {
      it('should return different colors based on behind text flag', () => {
        const palette = palettes.default;

        const color1 = palette.getCategoricalColor(
          [
            {
              name: 'abc',
              rankAtDepth: 0,
              totalSeriesAtDepth: 5,
            },
          ],
          {
            syncColors: true,
          }
        );
        const color2 = palette.getCategoricalColor(
          [
            {
              name: 'abc',
              rankAtDepth: 0,
              totalSeriesAtDepth: 5,
            },
          ],
          {
            behindText: true,
            syncColors: true,
          }
        );

        if (legacy) {
          expect(color1).not.toEqual(color2);
        } else {
          // no behind text coloring in new palettes
          expect(color1).toEqual(color2);
        }
      });

      it('should return different colors for different keys', () => {
        const palette = palettes.default;

        const color1 = palette.getCategoricalColor(
          [
            {
              name: 'abc',
              rankAtDepth: 0,
              totalSeriesAtDepth: 5,
            },
          ],
          {
            syncColors: true,
          }
        );
        const color2 = palette.getCategoricalColor(
          [
            {
              name: 'def',
              rankAtDepth: 0,
              totalSeriesAtDepth: 5,
            },
          ],
          {
            syncColors: true,
          }
        );
        expect(color1).not.toEqual(color2);
      });

      it('should return the same color for the same key, irregardless of rank', () => {
        const palette = palettes.default;

        const color1 = palette.getCategoricalColor(
          [
            {
              name: 'hij',
              rankAtDepth: 0,
              totalSeriesAtDepth: 5,
            },
          ],
          {
            syncColors: true,
          }
        );
        const color2 = palette.getCategoricalColor(
          [
            {
              name: 'hij',
              rankAtDepth: 5,
              totalSeriesAtDepth: 5,
            },
          ],
          {
            syncColors: true,
          }
        );
        expect(color1).toEqual(color2);
      });

      it('should return the same color for different positions on outer series layers', () => {
        const palette = palettes.default;

        const color1 = palette.getCategoricalColor(
          [
            {
              name: 'klm',
              rankAtDepth: 0,
              totalSeriesAtDepth: 5,
            },
            {
              name: 'def',
              rankAtDepth: 0,
              totalSeriesAtDepth: 2,
            },
          ],
          {
            syncColors: true,
          }
        );
        const color2 = palette.getCategoricalColor(
          [
            {
              name: 'klm',
              rankAtDepth: 3,
              totalSeriesAtDepth: 5,
            },
            {
              name: 'ghj',
              rankAtDepth: 1,
              totalSeriesAtDepth: 1,
            },
          ],
          {
            syncColors: true,
          }
        );
        expect(color1).toEqual(color2);
      });

      if (legacy) {
        it('should return the same index of the behind text palette for same key', () => {
          const palette = palettes.default;

          const color1 = palette.getCategoricalColor(
            [
              {
                name: 'klm',
                rankAtDepth: 0,
                totalSeriesAtDepth: 5,
              },
              {
                name: 'def',
                rankAtDepth: 0,
                totalSeriesAtDepth: 2,
              },
            ],
            {
              syncColors: true,
            }
          );
          const color2 = palette.getCategoricalColor(
            [
              {
                name: 'klm',
                rankAtDepth: 3,
                totalSeriesAtDepth: 5,
              },
              {
                name: 'ghj',
                rankAtDepth: 1,
                totalSeriesAtDepth: 1,
              },
            ],
            {
              syncColors: true,
              behindText: true,
            }
          );
          const color1Index = euiPaletteColorBlind({ rotations: 2 }).indexOf(color1!);
          const color2Index = euiPaletteColorBlindBehindText({ rotations: 2 }).indexOf(color2!);

          expect(color1Index).toEqual(color2Index);
        });
      }
    });
  });

  describe('elastic_line_optimized palette', () => {
    it('should be registered and return colors', () => {
      const palette = palettes.elastic_line_optimized;
      expect(palette).toBeDefined();
      const colors = palette.getCategoricalColors(10);
      expect(colors).toHaveLength(10);
    });

    it('should return different colors based on rank at current series', () => {
      const palette = palettes.elastic_line_optimized;
      const color1 = palette.getCategoricalColor([
        {
          name: 'abc',
          rankAtDepth: 0,
          totalSeriesAtDepth: 5,
        },
      ]);
      const color2 = palette.getCategoricalColor([
        {
          name: 'abc',
          rankAtDepth: 1,
          totalSeriesAtDepth: 5,
        },
      ]);
      expect(color1).not.toEqual(color2);
    });

    it('should produce a different color order than the default palette', () => {
      const defaultColors = palettes.default.getCategoricalColors(10);
      const lineOptimizedColors = palettes.elastic_line_optimized.getCategoricalColors(10);
      expect(lineOptimizedColors).not.toEqual(defaultColors);
    });

    it('should generate a system_palette expression', () => {
      const palette = palettes.elastic_line_optimized;
      const expression = palette.toExpression({});
      expect(expression).toEqual({
        type: 'expression',
        chain: [
          {
            type: 'function',
            function: 'system_palette',
            arguments: {
              name: ['elastic_line_optimized'],
            },
          },
        ],
      });
    });

    it('should not be selectable for new charts', () => {
      expect(palettes.elastic_line_optimized.internal).toBe(true);
    });
  });

  describe('elastic_lines palette', () => {
    it('should be registered and selectable', () => {
      const palette = palettes.elastic_lines;
      expect(palette).toBeDefined();
      expect(palette.internal).toBeFalsy();
      expect(palette.getCategoricalColors(12)).toHaveLength(12);
    });

    it('should keep the legacy line palette colors for the first 5 series', () => {
      const legacyColors = palettes.elastic_line_optimized.getCategoricalColors(5);
      const extendedColors = palettes.elastic_lines.getCategoricalColors(5);
      expect(extendedColors).toEqual(legacyColors);
    });

    it('should generate a system_palette expression', () => {
      const expression = palettes.elastic_lines.toExpression({});
      expect(expression.chain[0].arguments.name).toEqual(['elastic_lines']);
    });
  });

  describe('elastic_10 palette', () => {
    it('should be registered as internal and return 10 base colors', () => {
      const palette = palettes.elastic_10;
      expect(palette).toBeDefined();
      expect(palette.internal).toBe(true);
      expect(palette.getCategoricalColors(10)).toEqual(
        euiPaletteColorBlind({ rotations: 1, extended: false }).map((c) => c.toLowerCase())
      );
    });
  });

  describe('gradient palette', () => {
    const palette = palettes.warm;

    it('should use the whole gradient', () => {
      const wholePalette = palette.getCategoricalColors(10);
      const color1 = palette.getCategoricalColor([
        {
          name: 'abc',
          rankAtDepth: 0,
          totalSeriesAtDepth: 10,
        },
      ]);
      const color2 = palette.getCategoricalColor([
        {
          name: 'def',
          rankAtDepth: 9,
          totalSeriesAtDepth: 10,
        },
      ]);
      expect(color1).toEqual(wholePalette[0]);
      expect(color2).toEqual(wholePalette[9]);
    });
  });

  describe('custom palette', () => {
    const palette = palettes.custom;
    it('should return different colors based on rank at current series', () => {
      const color1 = palette.getCategoricalColor(
        [
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 5,
          },
        ],
        {},
        {
          colors: ['#00ff00', '#000000'],
        }
      );
      const color2 = palette.getCategoricalColor(
        [
          {
            name: 'abc',
            rankAtDepth: 1,
            totalSeriesAtDepth: 5,
          },
        ],
        {},
        {
          colors: ['#00ff00', '#000000'],
        }
      );
      expect(color1).not.toEqual(color2);
    });

    it('should return the same color for different positions on outer series layers', () => {
      const color1 = palette.getCategoricalColor(
        [
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 5,
          },
          {
            name: 'def',
            rankAtDepth: 0,
            totalSeriesAtDepth: 2,
          },
        ],
        {},
        {
          colors: ['#00ff00', '#000000'],
        }
      );
      const color2 = palette.getCategoricalColor(
        [
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 5,
          },
          {
            name: 'ghj',
            rankAtDepth: 1,
            totalSeriesAtDepth: 1,
          },
        ],
        {},
        {
          colors: ['#00ff00', '#000000'],
        }
      );
      expect(color1).toEqual(color2);
    });

    it('should use passed in colors', () => {
      const color = palette.getCategoricalColor(
        [
          {
            name: 'abc',
            rankAtDepth: 0,
            totalSeriesAtDepth: 10,
          },
        ],
        {},
        {
          colors: ['#00ff00', '#000000'],
          gradient: true,
        }
      );
      expect(color).toEqual('#00ff00');
    });

    // just an integration test here. More in depth tests on the subject can be found on the helper file
    it('should return a color for the given value with its domain', () => {
      expect(
        palette.getColorForValue!(
          0,
          { colors: ['red', 'green', 'blue'], stops: [], gradient: false },
          { min: 0, max: 100 }
        )
      ).toBe('red');
    });

    it('should return a color for the given value with its domain based on custom stops', () => {
      expect(
        palette.getColorForValue!(
          60,
          {
            colors: ['red', 'green', 'blue'],
            stops: [10, 50, 100],
            range: 'percent',
            gradient: false,
            rangeMin: 0,
            rangeMax: 100,
          },
          { min: 0, max: 100 }
        )
      ).toBe('blue');
    });

    // just make sure to not have broken anything
    it('should work with only legacy arguments, filling with default values the new ones', () => {
      expect(palette.toExpression({ colors: [], gradient: false })).toEqual({
        type: 'expression',
        chain: [
          {
            type: 'function',
            function: 'palette',
            arguments: {
              color: [],
              gradient: [false],
              reverse: [false],
              continuity: ['above'],
              stop: [],
              range: ['percent'],
              rangeMax: [],
              rangeMin: [],
            },
          },
        ],
      });
    });
  });
});
