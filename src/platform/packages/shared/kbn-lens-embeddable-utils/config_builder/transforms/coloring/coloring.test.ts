/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ColorMapping,
  CustomPaletteParams,
  PaletteContinuity,
  PaletteOutput,
} from '@kbn/coloring';
import { DEFAULT_COLOR_STEPS } from '@kbn/coloring';
import { getPalettes } from '@kbn/palettes';
import type { KbnPaletteId } from '@kbn/palettes';
import type {
  ColorByValueStep,
  ColorByValueType,
  ColorMappingType,
  StaticColorType,
} from '../../schema/color';
import {
  getSingleValuePercentColor,
  fromColorByValueAPIToLensState,
  fromColorByValueLensStateToAPI,
  fromStaticColorLensStateToAPI,
  fromStaticColorAPIToLensState,
  fromColorMappingAPIToLensState,
  fromColorMappingLensStateToAPI,
  isColorByValueAbsolute,
  isColorByValuePalette,
  LEGACY_PALETTE_PREFIX,
} from './coloring';

import * as percentageMocks from './percentage.mocks';
import * as absoluteMocks from './absolute.mocks';
import * as badMaxStepsMocks from './bad_max_step.mocks';

const SEMANTIC_PALETTE: KbnPaletteId = 'default';

/**
 * A single band as the Lens editor saves it: the stop is the data max at edit time (3439), not one
 * of the band's bounds. Open bounds are infinite in memory.
 */
const getSingleBandPalette = (
  params: Partial<CustomPaletteParams>
): PaletteOutput<CustomPaletteParams> => ({
  type: 'palette',
  name: 'custom',
  params: {
    name: 'custom',
    reverse: false,
    rangeType: 'number',
    stops: [{ color: 'red', stop: 3439 }],
    ...params,
  },
});

/** A palette as a saved object stores it: JSON turns the infinite bounds into `null`. */
const toStored = (
  palette: PaletteOutput<CustomPaletteParams>
): PaletteOutput<CustomPaletteParams> => JSON.parse(JSON.stringify(palette));
const CATEGORICAL_PALETTE: KbnPaletteId = 'eui_amsterdam';

describe('Color util transforms', () => {
  describe('fromColorByValueAPIToLensState', () => {
    it('should return undefined when color is undefined', () => {
      expect(fromColorByValueAPIToLensState(undefined)).toBeUndefined();
    });

    it('should convert absolute range color steps', () => {
      const colorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 0 },
          { color: 'green', gte: 0, lt: 100 },
          { color: 'blue', gte: 100 },
        ],
      };

      const result = fromColorByValueAPIToLensState(colorByValue);

      expect(result).toEqual({
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'number',
          continuity: 'all',
          reverse: false,
          // @ts-expect-error - This can be null
          rangeMax: null,
          // @ts-expect-error - This can be null
          rangeMin: null,
          stops: [
            { color: 'red', stop: 0 },
            { color: 'green', stop: 100 },
            // @ts-expect-error - This can be null
            { color: 'blue', stop: null },
          ],
          colorStops: [
            // @ts-expect-error - This can be null
            { color: 'red', stop: null },
            { color: 'green', stop: 0 },
            { color: 'blue', stop: 100 },
          ],
        },
      } satisfies PaletteOutput<CustomPaletteParams>);
    });

    it('should convert percentage range color with implied min/max values', () => {
      const colorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'percentage',
        steps: [
          { color: 'red', gte: 10, lt: 50 },
          { color: 'green', gte: 50, lt: 90 },
        ],
      };

      const result = fromColorByValueAPIToLensState(colorByValue);

      expect(result).toEqual({
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'percent',
          continuity: 'none',
          reverse: false,
          rangeMin: 10,
          rangeMax: 90,
          stops: [
            { color: 'red', stop: 50 },
            { color: 'green', stop: 90 },
          ],
          colorStops: [
            { color: 'red', stop: 10 },
            { color: 'green', stop: 50 },
          ],
        },
      } satisfies PaletteOutput<CustomPaletteParams>);
    });

    it.each<[name: string, min: number | undefined | null, max: number | undefined | null]>([
      ['Infinity', -Infinity, Infinity],
      ['null', null, null],
      ['undefined', undefined, undefined],
    ])('should convert ranges with implied min/max values as "%s"', (_, min, max) => {
      const colorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', gte: min, lt: 10 },
          { color: 'yellow', gte: 10, lt: 50 },
          { color: 'green', gte: 50, lte: max },
        ],
      };

      const result = fromColorByValueAPIToLensState(colorByValue);

      expect(result).toMatchObject({
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'number',
          // @ts-expect-error - This can be null
          rangeMin: min ?? null, // uses null as fallback if undefined
          // @ts-expect-error - This can be null
          rangeMax: max ?? null, // uses null as fallback if undefined
          stops: [
            { color: 'red', stop: 10 },
            { color: 'yellow', stop: 50 },
            // @ts-expect-error - This can be null
            { color: 'green', stop: max ?? null }, // uses null as fallback if undefined
          ],
        },
      } satisfies PaletteOutput<CustomPaletteParams>);
    });

    it('should default to absolute range when range is not specified', () => {
      const colorByValue = {
        type: 'dynamic',
        steps: [{ color: 'red', gte: 0, lte: 50 }],
      } satisfies Partial<ColorByValueType> as ColorByValueType;

      const result = fromColorByValueAPIToLensState(colorByValue);

      expect(result?.params?.rangeType).toBe('number');
    });

    describe('named palette (distributed_palette)', () => {
      it('should build a named palette with empty stops and default bands/range/continuity', () => {
        const colorByValue: ColorByValueType = {
          type: 'distributed_palette',
          palette: 'status',
        };

        const result = fromColorByValueAPIToLensState(colorByValue);

        expect(result).toEqual({
          type: 'palette',
          name: 'status',
          params: {
            name: 'status',
            reverse: false,
            rangeType: 'percent',
            continuity: 'all',
            steps: DEFAULT_COLOR_STEPS,
          },
        } satisfies PaletteOutput<CustomPaletteParams>);
      });

      it('should use the provided number of bands for the palette steps', () => {
        const colorByValue: ColorByValueType = {
          type: 'distributed_palette',
          palette: 'status',
        };

        const result = fromColorByValueAPIToLensState(colorByValue, 3);

        expect(result?.params?.steps).toBe(3);
      });

      it('should prefer the steps carried by the config over the chart default band count', () => {
        const colorByValue: ColorByValueType = {
          type: 'distributed_palette',
          palette: 'status',
          steps: 5,
        };

        const result = fromColorByValueAPIToLensState(colorByValue, 3);

        expect(result?.params?.steps).toBe(5);
      });

      it('should use numeric range type when useNumericRange is true', () => {
        const colorByValue: ColorByValueType = {
          type: 'distributed_palette',
          palette: 'status',
        };

        const result = fromColorByValueAPIToLensState(colorByValue, 3, true);

        expect(result?.params?.rangeType).toBe('number');
      });
    });

    describe('legacy_dynamic palette', () => {
      it('should rebuild a legacy palette as a named palette without stops', () => {
        const colorByValue: ColorByValueType = {
          type: 'legacy_dynamic',
          range: 'percentage',
          palette: 'temperature',
          shift: false,
          steps: [
            { color: 'red', gte: 0, lt: 50 },
            { color: 'green', gte: 50, lt: 90 },
            { color: 'blue', gte: 90 },
          ],
        };

        const result = fromColorByValueAPIToLensState(colorByValue, 3);

        expect(result).toEqual({
          type: 'palette',
          name: 'temperature',
          params: {
            name: 'temperature',
            reverse: false,
            // default range type for distributed palettes
            rangeType: 'percent',
            // default continuity for distributed palettes
            continuity: 'all',
            steps: 3,
          },
        } satisfies PaletteOutput<CustomPaletteParams>);
      });

      it('should ignore the shift flag', () => {
        const base = {
          type: 'legacy_dynamic',
          range: 'absolute',
          palette: 'temperature',
          steps: [
            { color: 'red', gte: 0, lt: 50 },
            { color: 'blue', gte: 50, lte: 100 },
          ],
        } satisfies Partial<ColorByValueType>;

        const shifted = fromColorByValueAPIToLensState({
          ...base,
          shift: true,
        });
        const unshifted = fromColorByValueAPIToLensState({
          ...base,
          shift: false,
        });

        expect(shifted).toEqual(unshifted);
      });

      it('should ignore the rangeType/continuity and the number of steps and use the default per chart values passed as arguments', () => {
        const colorByValue: ColorByValueType = {
          type: 'legacy_dynamic',
          range: 'absolute',
          palette: 'temperature',
          shift: false,
          steps: [
            { color: 'red', gte: 0, lt: 50 },
            { color: 'green', gte: 50, lt: 90 },
            { color: 'blue', gte: 90 },
          ],
        };

        const result = fromColorByValueAPIToLensState(colorByValue, 4);

        expect(result).toEqual({
          type: 'palette',
          name: 'temperature',
          params: {
            name: 'temperature',
            reverse: false,
            rangeType: 'percent', // default range type for distributed palettes
            continuity: 'all', // default continuity for distributed palettes
            steps: 4, // the number of bands defined as argument
          },
        } satisfies PaletteOutput<CustomPaletteParams>);
      });
    });

    it('should merge the trailing same-color step of an open-ended single stop back into one stop', () => {
      // The forward transform encodes an open-ended single-stop palette as two
      // API steps (`lt` then open `gte`). The reverse transform must collapse
      // them back into a single stop, preserving open bounds (continuity 'all').
      const colorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 50 },
          { color: 'red', gte: 50 },
        ],
      };

      const result = fromColorByValueAPIToLensState(colorByValue);

      expect(result?.params?.stops).toEqual([{ color: 'red', stop: 50 }]);
      expect(result?.params?.colorStops).toEqual([{ color: 'red', stop: null }]);
      expect(result?.params?.rangeMin).toBeNull();
      expect(result?.params?.rangeMax).toBeNull();
      expect(result?.params?.continuity).toBe('all');
    });

    it('should not merge a trailing step with a different color', () => {
      const colorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 50 },
          { color: 'green', gte: 50 },
        ],
      };

      const result = fromColorByValueAPIToLensState(colorByValue);

      expect(result?.params?.stops).toEqual([
        { color: 'red', stop: 50 },
        { color: 'green', stop: null },
      ]);
    });

    it('should store the lower bound as the stop of a single band with no upper bound', () => {
      const result = fromColorByValueAPIToLensState({
        type: 'dynamic',
        range: 'absolute',
        steps: [{ color: 'red', gte: 11 }],
      });

      expect(result?.params).toEqual(
        expect.objectContaining({
          rangeMin: 11,
          rangeMax: null,
          continuity: 'above',
          stops: [{ color: 'red', stop: 11 }],
          colorStops: [{ color: 'red', stop: 11 }],
        })
      );
    });
  });

  describe('fromColorByValueLensStateToAPI', () => {
    it('should return undefined when color is undefined', () => {
      expect(fromColorByValueLensStateToAPI(undefined)).toBeUndefined();
    });

    it('should return undefined when color params are undefined', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
      };

      expect(fromColorByValueLensStateToAPI(palette)).toBeUndefined();
    });

    it('should convert absolute range palette to API format', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'number',
          stops: [
            { color: 'red', stop: 0 },
            { color: 'green', stop: 50 },
            { color: 'blue', stop: 100 },
          ],
          colorStops: [
            // @ts-expect-error - This can be null
            { color: 'red', stop: null },
            { color: 'green', stop: 0 },
            { color: 'blue', stop: 50 },
          ],
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toMatchObject({
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 0 },
          { color: 'green', gte: 0, lt: 50 },
          { color: 'blue', gte: 50 },
        ],
      } satisfies ColorByValueType);
    });

    it('should convert percentage range palette to API format', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'percent',
          rangeMin: 5,
          rangeMax: 95,
          continuity: 'none',
          stops: [
            { color: 'red', stop: 10 },
            { color: 'green', stop: 50 },
            { color: 'blue', stop: 90 },
          ],
          colorStops: [
            { color: 'red', stop: 5 },
            { color: 'green', stop: 10 },
            { color: 'blue', stop: 50 },
          ],
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toEqual({
        type: 'dynamic',
        range: 'percentage',
        steps: [
          { color: 'red', gte: 5, lt: 10 },
          { color: 'green', gte: 10, lt: 50 },
          { color: 'blue', gte: 50, lte: 95 },
        ],
      } satisfies ColorByValueType);
    });

    it.each<[name: string, min: number | undefined | null, max: number | undefined | null]>([
      ['Infinity', -Infinity, Infinity],
      ['null', null, null],
      ['undefined', undefined, undefined],
    ])('should convert with open-ended bounds as "%s"', (_, min, max) => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'number',
          // @ts-expect-error - This can be null
          rangeMin: min,
          // @ts-expect-error - This can be null
          rangeMax: max,
          stops: [
            { color: 'red', stop: 10 },
            { color: 'yellow', stop: 50 },
            { color: 'green', stop: 90 },
          ],
          continuity: 'all',
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toEqual({
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 10 },
          { color: 'yellow', gte: 10, lt: 50 },
          { color: 'green', gte: 50 },
        ],
      } satisfies ColorByValueType);
    });

    it('should handle single stop', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'number',
          stops: [{ color: 'red', stop: 50 }],
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toEqual({
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 50 },
          { color: 'red', gte: 50 },
        ],
      } satisfies ColorByValueType);
    });

    it('should handle two stops', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'number',
          stops: [
            { color: 'red', stop: 0 },
            { color: 'green', stop: 100 },
          ],
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toEqual({
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 0 },
          { color: 'green', gte: 0 },
        ],
      } satisfies ColorByValueType);
    });

    it('should default to percentage range when rangeType is not specified', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          stops: [{ color: 'red', stop: 50 }],
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toEqual({
        type: 'dynamic',
        range: 'percentage',
        steps: [
          { lt: 50, color: 'red' },
          { gte: 50, color: 'red' },
        ],
      } satisfies ColorByValueType);
    });

    it('should handle empty stops array', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          rangeType: 'number',
          stops: [],
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toEqual({
        type: 'dynamic',
        range: 'absolute',
        steps: [],
      } satisfies ColorByValueType);
    });

    it('should keep stored stop colors when reverse is set (reverse is a no-op)', () => {
      // `reverse` is a historical flag: the stops already carry the color order, so the
      // transform must not flip them (that would double-reverse migrated panels).
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          reverse: true,
          rangeType: 'number',
          stops: [
            { color: 'red', stop: 0 },
            { color: 'green', stop: 50 },
            { color: 'blue', stop: 100 },
          ],
          colorStops: [
            // @ts-expect-error - This can be null
            { color: 'red', stop: null },
            { color: 'green', stop: 0 },
            { color: 'blue', stop: 50 },
          ],
        },
      };

      const result = fromColorByValueLensStateToAPI(palette);

      expect(result).toMatchObject({
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 0 },
          { color: 'green', gte: 0, lt: 50 },
          { color: 'blue', gte: 50 },
        ],
      } satisfies ColorByValueType);
    });

    describe('single band', () => {
      it.each<[PaletteContinuity, Partial<CustomPaletteParams>, ColorByValueStep[]]>([
        [
          'above',
          { rangeMin: 2000, rangeMax: Infinity, colorStops: [{ color: 'red', stop: 2000 }] },
          [{ gte: 2000, color: 'red' }],
        ],
        [
          'none',
          { rangeMin: 2000, rangeMax: 3000, colorStops: [{ color: 'red', stop: 2000 }] },
          [{ gte: 2000, lte: 3000, color: 'red' }],
        ],
        [
          'below',
          { rangeMin: -Infinity, rangeMax: 3000, colorStops: [{ color: 'red', stop: -Infinity }] },
          [{ lte: 3000, color: 'red' }],
        ],
        [
          'all',
          {
            rangeMin: -Infinity,
            rangeMax: Infinity,
            colorStops: [{ color: 'red', stop: -Infinity }],
          },
          [
            { lt: 3439, color: 'red' },
            { gte: 3439, color: 'red' },
          ],
        ],
      ])(
        'should take the bounds of a band with continuity %s from the range',
        (continuity, params, steps) => {
          const palette = getSingleBandPalette({ continuity, ...params });

          for (const config of [palette, toStored(palette)]) {
            expect(fromColorByValueLensStateToAPI(config)).toEqual({
              type: 'dynamic',
              range: 'absolute',
              steps,
            } satisfies ColorByValueType);
          }
        }
      );

      it('should export a band with an infinite stop, as converted from TSVB, as one step', () => {
        const palette = getSingleBandPalette({
          continuity: 'above',
          rangeMin: 1000,
          rangeMax: Infinity,
          stops: [{ color: 'red', stop: Infinity }],
          colorStops: [{ color: 'red', stop: 1000 }],
        });

        for (const config of [palette, toStored(palette)]) {
          expect(fromColorByValueLensStateToAPI(config)).toEqual({
            type: 'dynamic',
            range: 'absolute',
            steps: [{ gte: 1000, color: 'red' }],
          } satisfies ColorByValueType);
        }
      });

      it('should fall back to the stop for a closed upper bound without a range max', () => {
        const palette = getSingleBandPalette({
          continuity: 'none',
          rangeMin: 0,
          stops: [{ color: 'red', stop: 50 }],
        });

        expect(fromColorByValueLensStateToAPI(palette)).toEqual({
          type: 'dynamic',
          range: 'absolute',
          steps: [{ gte: 0, lte: 50, color: 'red' }],
        } satisfies ColorByValueType);
      });
    });

    describe('named palette (distributed_palette)', () => {
      it('should convert a non-custom palette to a rangeless distributed_palette', () => {
        const palette: PaletteOutput<CustomPaletteParams> = {
          type: 'palette',
          name: 'status',
          params: {
            name: 'status',
            rangeType: 'percent',
            continuity: 'above',
            stops: [
              { color: 'red', stop: 0 },
              { color: 'green', stop: 50 },
              { color: 'blue', stop: 100 },
            ],
          },
        };

        const result = fromColorByValueLensStateToAPI(palette);

        expect(result).toEqual({
          type: 'distributed_palette',
          palette: 'status',
        } satisfies ColorByValueType);
      });

      it('should keep the band count when it differs from the chart default', () => {
        const palette: PaletteOutput<CustomPaletteParams> = {
          type: 'palette',
          name: 'status',
          params: { name: 'status', rangeType: 'percent', steps: 5 },
        };

        expect(fromColorByValueLensStateToAPI(palette, 3)).toEqual({
          type: 'distributed_palette',
          palette: 'status',
          steps: 5,
        } satisfies ColorByValueType);
      });

      it('should omit the band count when it equals the chart default', () => {
        const palette: PaletteOutput<CustomPaletteParams> = {
          type: 'palette',
          name: 'status',
          params: { name: 'status', rangeType: 'percent', steps: 3 },
        };

        expect(fromColorByValueLensStateToAPI(palette, 3)).toEqual({
          type: 'distributed_palette',
          palette: 'status',
        } satisfies ColorByValueType);
      });

      it('should round-trip a non-default band count', () => {
        const palette = fromColorByValueAPIToLensState(
          { type: 'distributed_palette', palette: 'status', steps: 5 },
          3
        );

        expect(fromColorByValueLensStateToAPI(palette, 3)).toEqual({
          type: 'distributed_palette',
          palette: 'status',
          steps: 5,
        } satisfies ColorByValueType);
      });

      it('should drop coloring for an invalid palette name', () => {
        const palette: PaletteOutput<CustomPaletteParams> = {
          type: 'palette',
          name: 'test',
          params: {
            name: 'test',
            rangeType: 'percent',
            continuity: 'above',
            stops: [
              { color: 'red', stop: 0 },
              { color: 'green', stop: 50 },
            ],
          },
        };

        expect(fromColorByValueLensStateToAPI(palette)).toBeUndefined();
      });
    });
  });

  describe('fromStaticColorLensStateToAPI', () => {
    it('should return undefined when color is undefined', () => {
      expect(fromStaticColorLensStateToAPI(undefined)).toBeUndefined();
    });

    it('should convert string color to static color type', () => {
      const color = '#ff0000';
      const result = fromStaticColorLensStateToAPI(color);

      expect(result).toEqual({
        type: 'static',
        color: '#ff0000',
      } satisfies StaticColorType);
    });

    it('should handle hex color codes', () => {
      expect(fromStaticColorLensStateToAPI('#123456')).toEqual({
        type: 'static',
        color: '#123456',
      } satisfies StaticColorType);
    });

    it('should handle named colors', () => {
      expect(fromStaticColorLensStateToAPI('red')).toEqual({
        type: 'static',
        color: 'red',
      } satisfies StaticColorType);
    });

    it('should handle rgb colors', () => {
      expect(fromStaticColorLensStateToAPI('rgb(255, 0, 0)')).toEqual({
        type: 'static',
        color: 'rgb(255, 0, 0)',
      } satisfies StaticColorType);
    });
  });

  describe('fromStaticColorAPIToLensState', () => {
    it('should return undefined when color is undefined', () => {
      expect(fromStaticColorAPIToLensState(undefined)).toBeUndefined();
    });

    it('should convert static color type to lens state format', () => {
      const staticColor: StaticColorType = {
        type: 'static',
        color: '#ff0000',
      };

      const result = fromStaticColorAPIToLensState(staticColor);

      expect(result).toEqual({
        color: '#ff0000',
      });
    });

    it('should handle different color formats in static color', () => {
      const hexColor: StaticColorType = { type: 'static', color: '#123456' };
      expect(fromStaticColorAPIToLensState(hexColor)).toEqual({ color: '#123456' });

      const namedColor: StaticColorType = { type: 'static', color: 'blue' };
      expect(fromStaticColorAPIToLensState(namedColor)).toEqual({ color: 'blue' });

      const rgbColor: StaticColorType = { type: 'static', color: 'rgb(0, 255, 0)' };
      expect(fromStaticColorAPIToLensState(rgbColor)).toEqual({ color: 'rgb(0, 255, 0)' });
    });
  });

  describe('fromColorMappingLensStateToAPI', () => {
    it('should convert basic', () => {
      expect(fromColorMappingLensStateToAPI(undefined)).toBeUndefined();
    });

    it('should convert legacy color palette', () => {
      const originalColorPalette: PaletteOutput = {
        type: 'palette',
        name: SEMANTIC_PALETTE,
      };

      const result = fromColorMappingLensStateToAPI(undefined, originalColorPalette);
      expect(result).toEqual({
        palette: `${LEGACY_PALETTE_PREFIX}${SEMANTIC_PALETTE}`,
        mode: 'categorical',
        mapping: [],
      });
    });

    it('should convert categorical color mapping with empty assignments', () => {
      const originalColorMapping: ColorMapping.Config = {
        paletteId: SEMANTIC_PALETTE,
        specialAssignments: [],
        assignments: [],
        colorMode: { type: 'categorical' },
      };

      const result = fromColorMappingLensStateToAPI(originalColorMapping);
      expect(result).toEqual({
        palette: SEMANTIC_PALETTE,
        mode: 'categorical',
        mapping: [],
      });
    });

    it('should convert categorical color mapping with only special assignments', () => {
      const originalColorMapping: ColorMapping.Config = {
        paletteId: SEMANTIC_PALETTE,
        specialAssignments: [
          { rules: [{ type: 'other' }], color: { type: 'loop' }, touched: false },
        ],
        assignments: [],
        colorMode: { type: 'categorical' },
      };

      const result = fromColorMappingLensStateToAPI(originalColorMapping);
      expect(result).toEqual({
        palette: SEMANTIC_PALETTE,
        mode: 'categorical',
        mapping: [],
      });
    });

    it('should convert categorical color mapping with mixed assignments', () => {
      const originalColorMapping: ColorMapping.Config = {
        paletteId: SEMANTIC_PALETTE,
        specialAssignments: [],
        assignments: [
          {
            rules: [{ type: 'raw', value: 'value1' }],
            color: { type: 'colorCode', colorCode: '#ff0000' },
            touched: false,
          },
          {
            rules: [
              { type: 'raw', value: 'value2' },
              { type: 'raw', value: 'value3' },
            ],
            color: { type: 'colorCode', colorCode: '#00ff00' },
            touched: false,
          },
          {
            rules: [{ type: 'raw', value: 'value1' }],
            color: { type: 'categorical', colorIndex: 1, paletteId: CATEGORICAL_PALETTE },
            touched: false,
          },
        ],
        colorMode: { type: 'categorical' },
      };

      const result = fromColorMappingLensStateToAPI(originalColorMapping);
      expect(result).toEqual({
        palette: SEMANTIC_PALETTE,
        mode: 'categorical',
        mapping: [
          { color: { type: 'color_code', value: '#ff0000' }, values: ['value1'] },
          { color: { type: 'color_code', value: '#00ff00' }, values: ['value2', 'value3'] },
          {
            color: { type: 'from_palette', palette: CATEGORICAL_PALETTE, index: 1 },
            values: ['value1'],
          },
        ],
      });
    });

    it('should convert gradient color mapping from palette', () => {
      const originalColorMapping: ColorMapping.Config = {
        paletteId: SEMANTIC_PALETTE,
        specialAssignments: [],
        assignments: [],
        colorMode: {
          type: 'gradient',
          steps: [
            {
              type: 'categorical',
              colorIndex: 1,
              paletteId: CATEGORICAL_PALETTE,
              touched: true,
            },
          ],
          sort: 'desc',
        },
      };

      const result = fromColorMappingLensStateToAPI(originalColorMapping);
      expect(result).toEqual({
        palette: SEMANTIC_PALETTE,
        mode: 'gradient',
        mapping: [],
        sort: 'desc',
        gradient: [{ index: 1, palette: CATEGORICAL_PALETTE, type: 'from_palette' }],
      });
    });

    it('should convert gradient color mapping from color code', () => {
      const originalColorMapping: ColorMapping.Config = {
        paletteId: SEMANTIC_PALETTE,
        specialAssignments: [],
        assignments: [],
        colorMode: {
          type: 'gradient',
          steps: [
            { type: 'colorCode', colorCode: '#ff0000', touched: false },
            { type: 'colorCode', colorCode: '#ffff00', touched: false },
            { type: 'colorCode', colorCode: '#0000ff', touched: true },
          ],
          sort: 'asc',
        },
      };

      const result = fromColorMappingLensStateToAPI(originalColorMapping);
      expect(result).toEqual({
        palette: SEMANTIC_PALETTE,
        mode: 'gradient',
        mapping: [],
        sort: 'asc',
        gradient: [
          { type: 'color_code', value: '#ff0000' },
          { type: 'color_code', value: '#ffff00' },
          { type: 'color_code', value: '#0000ff' },
        ],
      });
    });
  });

  describe('fromColorMappingAPIToLensState', () => {
    it('should convert undefined color mapping', () => {
      expect(fromColorMappingAPIToLensState(undefined)).toBeUndefined();
    });

    it('should convert legacy color mapping', () => {
      expect(
        fromColorMappingAPIToLensState({
          palette: `${LEGACY_PALETTE_PREFIX}${SEMANTIC_PALETTE}`,
          mode: 'categorical',
          mapping: [],
        })
      ).toEqual({
        palette: {
          type: 'palette',
          name: SEMANTIC_PALETTE,
        },
      });
    });

    it('should convert empty mapping correctly', () => {
      expect(
        fromColorMappingAPIToLensState({
          palette: SEMANTIC_PALETTE,
          mode: 'categorical',
          mapping: [],
        })
      ).toEqual({
        colorMapping: {
          colorMode: { type: 'categorical' },
          paletteId: SEMANTIC_PALETTE,
          assignments: [],
          specialAssignments: [{ color: { type: 'loop' }, rules: [{ type: 'other' }] }],
        },
      });
    });

    it('should convert gradient color mapping', () => {
      const result = fromColorMappingAPIToLensState({
        palette: SEMANTIC_PALETTE,
        mode: 'gradient',
        mapping: [],
        sort: 'desc',
        gradient: [{ index: 1, palette: 'no_default', type: 'from_palette' }],
      });
      expect(result).toEqual({
        colorMapping: {
          paletteId: SEMANTIC_PALETTE,
          specialAssignments: [
            {
              color: { type: 'loop' },
              rules: [{ type: 'other' }],
            },
          ],
          assignments: [],
          colorMode: {
            type: 'gradient',
            steps: [{ type: 'categorical', colorIndex: 1, paletteId: 'no_default' }],
            sort: 'desc',
          },
        },
      });
    });
  });

  describe('round-trip conversions', () => {
    describe('percentage range', () => {
      it.each([
        ['no limit', percentageMocks.noLimitPalette],
        ['lower limit', percentageMocks.lowerLimitPalette],
        ['upper limit', percentageMocks.upperLimitPalette],
        ['upper and lower limit', percentageMocks.upperAndLowerLimitPalette],
      ])('should convert lens palette state to API and back - %s', (_, palette) => {
        const apiColorByValue = fromColorByValueLensStateToAPI(palette);
        const returnedPaletteState = fromColorByValueAPIToLensState(apiColorByValue);

        expect(returnedPaletteState).toEqual(palette);
      });
    });

    describe('absolute range', () => {
      it.each([
        ['no limit', absoluteMocks.noLimitPalette],
        ['lower limit', absoluteMocks.lowerLimitPalette],
        ['upper limit', absoluteMocks.upperLimitPalette],
        ['upper and lower limit', absoluteMocks.upperAndLowerLimitPalette],
      ])('should convert lens palette state to API and back - %s', (_, palette) => {
        const apiColorByValue = fromColorByValueLensStateToAPI(palette);
        const returnedPaletteState = fromColorByValueAPIToLensState(apiColorByValue);

        expect(returnedPaletteState).toEqual(palette);
      });
    });

    describe('bad max steps', () => {
      it.each([
        ['no limit', badMaxStepsMocks.noLimitPalette],
        ['lower limit', badMaxStepsMocks.lowerLimitPalette],
        ['upper and lower limit', badMaxStepsMocks.upperAndLowerLimitPalette],
      ])('should convert lens palette state to API and back - %s', (_, palette) => {
        const apiColorByValue = fromColorByValueLensStateToAPI(palette);
        const returnedPaletteState = fromColorByValueAPIToLensState(apiColorByValue);

        // Currently the final stop value is set to the domain max or the implicit max value
        // instead of the more accurate rangeMax value. We need to override the final stop
        // value to the rangeMax value, to match that of the transformed state.
        // @ts-expect-error - This can be null
        palette.params!.stops!.at(-1)!.stop = palette.params!.rangeMax ?? null;

        expect(returnedPaletteState).toEqual(palette);
      });
    });

    it('should maintain data integrity for static colors', () => {
      const originalColor = '#ff0000';
      const apiFormat = fromStaticColorLensStateToAPI(originalColor);
      const backToLensState = fromStaticColorAPIToLensState(apiFormat);

      expect(backToLensState?.color).toBe(originalColor);
    });

    it('should maintain data integrity for absolute range color by value', () => {
      const originalColorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 50 },
          { color: 'green', gte: 50, lt: 100 },
          { color: 'blue', gte: 100 },
        ],
      };

      const lensState = fromColorByValueAPIToLensState(originalColorByValue);
      const backToAPI = fromColorByValueLensStateToAPI(lensState);

      expect(backToAPI).toEqual(originalColorByValue);
    });

    it('should maintain data integrity with falsy min', () => {
      const originalColorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', gte: 0, lt: 50 },
          { color: 'blue', gte: 50 },
        ],
      };

      const lensState = fromColorByValueAPIToLensState(originalColorByValue);
      const backToAPI = fromColorByValueLensStateToAPI(lensState);

      expect(backToAPI).toEqual(originalColorByValue);
    });

    it('should maintain data integrity with falsy max', () => {
      const originalColorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: -50 },
          { color: 'blue', gte: -50, lte: 0 },
        ],
      };

      const lensState = fromColorByValueAPIToLensState(originalColorByValue);
      const backToAPI = fromColorByValueLensStateToAPI(lensState);

      expect(backToAPI).toEqual(originalColorByValue);
    });

    it('should maintain data integrity for percentage range color by value', () => {
      const originalColorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'percentage',
        steps: [
          { color: 'red', gte: 5, lt: 90 },
          { color: 'green', gte: 90, lte: 95 },
        ],
      };

      const lensState = fromColorByValueAPIToLensState(originalColorByValue);
      const backToAPI = fromColorByValueLensStateToAPI(lensState);

      expect(backToAPI).toEqual(originalColorByValue);
    });

    it('should maintain data integrity for an open-ended single stop (continuity all)', () => {
      // The forward transform emits two API steps for a single stop and the
      // reverse transform merges them back; this guards that both halves cancel.
      const originalColorByValue: ColorByValueType = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', lt: 50 },
          { color: 'red', gte: 50 },
        ],
      };

      const lensState = fromColorByValueAPIToLensState(originalColorByValue);
      const backToAPI = fromColorByValueLensStateToAPI(lensState);

      expect(backToAPI).toEqual(originalColorByValue);
    });

    it('should round-trip a single-stop lens palette state to API and back', () => {
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          reverse: false,
          rangeType: 'number',
          // @ts-expect-error - open-ended single stop
          rangeMin: null,
          // @ts-expect-error - open-ended single stop
          rangeMax: null,
          continuity: 'all',
          stops: [{ color: 'red', stop: 50 }],
          colorStops: [
            // @ts-expect-error - This can be null
            { color: 'red', stop: null },
          ],
        },
      };

      const apiColorByValue = fromColorByValueLensStateToAPI(palette);
      const returnedPaletteState = fromColorByValueAPIToLensState(apiColorByValue);

      expect(returnedPaletteState).toEqual(palette);
    });

    it.each([0, 2000])(
      'should preserve two same-color steps with an explicit lower bound of %i',
      (gte) => {
        const config = {
          type: 'dynamic',
          range: 'absolute',
          steps: [
            { gte, lt: 3439, color: 'red' },
            { gte: 3439, color: 'red' },
          ],
        } satisfies ColorByValueType;

        expect(fromColorByValueLensStateToAPI(fromColorByValueAPIToLensState(config))).toEqual(
          config
        );
      }
    );

    describe('single band', () => {
      it.each<[string, ColorByValueType]>([
        [
          'no upper bound',
          { type: 'dynamic', range: 'absolute', steps: [{ gte: 11, color: 'red' }] },
        ],
        [
          'no upper bound, percentage',
          { type: 'dynamic', range: 'percentage', steps: [{ gte: 11, color: 'red' }] },
        ],
        [
          'both bounds',
          { type: 'dynamic', range: 'absolute', steps: [{ gte: 30, lte: 80, color: 'red' }] },
        ],
        [
          'no lower bound',
          { type: 'dynamic', range: 'absolute', steps: [{ lte: 30, color: 'red' }] },
        ],
      ])(
        'should round-trip a single step with %s from API to state and back',
        (_, colorByValue) => {
          expect(
            fromColorByValueLensStateToAPI(fromColorByValueAPIToLensState(colorByValue))
          ).toEqual(colorByValue);
        }
      );

      it('should normalize a single lt step to the inclusive upper bound stored by Lens', () => {
        const palette = fromColorByValueAPIToLensState({
          type: 'dynamic',
          range: 'absolute',
          steps: [{ lt: 0, color: 'red' }],
        });

        expect(fromColorByValueLensStateToAPI(palette)).toEqual({
          type: 'dynamic',
          range: 'absolute',
          steps: [{ lte: 0, color: 'red' }],
        } satisfies ColorByValueType);
      });

      it.each<[PaletteContinuity, Partial<CustomPaletteParams>, Partial<CustomPaletteParams>]>([
        [
          'none',
          { rangeMin: 2000, rangeMax: 3000, colorStops: [{ color: 'red', stop: 2000 }] },
          { rangeMin: 2000, rangeMax: 3000, stops: [{ color: 'red', stop: 3000 }] },
        ],
        [
          'below',
          { rangeMin: -Infinity, rangeMax: 3000, colorStops: [{ color: 'red', stop: -Infinity }] },
          { rangeMax: 3000, stops: [{ color: 'red', stop: 3000 }] },
        ],
        [
          'above',
          { rangeMin: 2000, rangeMax: Infinity, colorStops: [{ color: 'red', stop: 2000 }] },
          { rangeMin: 2000, stops: [{ color: 'red', stop: 2000 }] },
        ],
      ])(
        'should keep the bounds of an editor-saved band with continuity %s from state to API and back',
        (continuity, params, expected) => {
          const palette = getSingleBandPalette({ continuity, ...params });

          expect(
            fromColorByValueAPIToLensState(fromColorByValueLensStateToAPI(toStored(palette)))
              ?.params
          ).toEqual(expect.objectContaining({ continuity, ...expected }));
        }
      );

      it.each([-Infinity, Infinity])(
        'should round-trip a fully open band when the data max is %s',
        (stop) => {
          const palette = getSingleBandPalette({
            continuity: 'all',
            rangeMin: -Infinity,
            rangeMax: Infinity,
            stops: [{ color: 'red', stop }],
            colorStops: [{ color: 'red', stop: -Infinity }],
          });

          for (const config of [palette, toStored(palette)]) {
            const api = fromColorByValueLensStateToAPI(config);
            expect(api).toEqual({
              type: 'dynamic',
              range: 'absolute',
              steps: [
                { lt: 0, color: 'red' },
                { gte: 0, color: 'red' },
              ],
            } satisfies ColorByValueType);
            expect(fromColorByValueAPIToLensState(api)?.params).toMatchObject({
              continuity: 'all',
              stops: [{ color: 'red', stop: 0 }],
            });
          }
        }
      );

      it('should give a band saved through the API with a null stop a finite stop', () => {
        const savedThroughApi = toStored(
          getSingleBandPalette({
            continuity: 'above',
            rangeMin: 11,
            rangeMax: Infinity,
            stops: [{ color: 'red', stop: Infinity }],
            colorStops: [{ color: 'red', stop: 11 }],
          })
        );

        expect(
          fromColorByValueAPIToLensState(fromColorByValueLensStateToAPI(savedThroughApi))?.params
            ?.stops
        ).toEqual([{ color: 'red', stop: 11 }]);
      });
    });

    it('should keep colors for a migrated reversed custom palette on round-trip', () => {
      // Older editors/migrations saved the stops already in display order and kept
      // `reverse: true` only as a historical memo. The transform must not re-apply it,
      // so the colors survive a round-trip in their stored order (not flipped) and the
      // flag is normalized back to `false`.
      const palette: PaletteOutput<CustomPaletteParams> = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          reverse: true,
          rangeType: 'number',
          rangeMin: 0,
          rangeMax: 100,
          continuity: 'none',
          stops: [
            { color: 'red', stop: 33 },
            { color: 'green', stop: 66 },
            { color: 'blue', stop: 100 },
          ],
          colorStops: [
            { color: 'red', stop: 0 },
            { color: 'green', stop: 33 },
            { color: 'blue', stop: 66 },
          ],
        },
      };

      const api = fromColorByValueLensStateToAPI(palette);
      expect(api).toEqual({
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { color: 'red', gte: 0, lt: 33 },
          { color: 'green', gte: 33, lt: 66 },
          { color: 'blue', gte: 66, lte: 100 },
        ],
      } satisfies ColorByValueType);

      const returned = fromColorByValueAPIToLensState(api);
      expect(returned?.params?.stops?.map(({ color }) => color)).toEqual(['red', 'green', 'blue']);
      expect(returned?.params?.reverse).toBe(false);
    });

    it('should maintain data integrity for categorical color mapping with specific color codes', () => {
      const originalColorMapping: ColorMappingType = {
        palette: SEMANTIC_PALETTE,
        mode: 'categorical',
        mapping: [
          {
            values: ['value1', 'value2', 'value3'],
            color: { type: 'color_code', value: '#ff0000' },
          },
        ],
        unassigned: { type: 'color_code', value: '#00ff00' },
      };

      const lensState = fromColorMappingAPIToLensState(originalColorMapping);
      expect(lensState).toBeDefined();
      expect('colorMapping' in lensState!).toBe(true);
      const backToAPI = fromColorMappingLensStateToAPI(
        (lensState as { colorMapping: ColorMapping.Config }).colorMapping
      );

      expect(backToAPI).toEqual(originalColorMapping);
    });

    it('should maintain data integrity for categorical color mapping with mixed assignments', () => {
      const originalColorMapping: ColorMappingType = {
        palette: SEMANTIC_PALETTE,
        mode: 'categorical',
        mapping: [
          {
            values: ['value1', 'value2', 'value3'],
            color: { type: 'color_code', value: '#ff0000' },
          },
          {
            values: ['value4', 'value5'],
            color: { type: 'from_palette', index: 2, palette: 'no_default' },
          },
        ],
      };

      const lensState = fromColorMappingAPIToLensState(originalColorMapping);
      expect(lensState).toBeDefined();
      expect('colorMapping' in lensState!).toBe(true);
      const backToAPI = fromColorMappingLensStateToAPI(
        (lensState as { colorMapping: ColorMapping.Config }).colorMapping
      );

      expect(backToAPI).toEqual(originalColorMapping);
    });

    describe('match rules', () => {
      it('should rebuild match rules as raw rules on round-trip (render-equivalent, lossy discriminator)', () => {
        const lensState: ColorMapping.Config = {
          paletteId: SEMANTIC_PALETTE,
          specialAssignments: [],
          assignments: [
            {
              rules: [
                { type: 'raw', value: 1000 },
                { type: 'match', pattern: 'CaseSensitive', matchEntireWord: true, matchCase: true },
                { type: 'match', pattern: 'LOWERCASE_ME', matchEntireWord: true, matchCase: false },
              ],
              color: { type: 'colorCode', colorCode: '#ff0000' },
              touched: false,
            },
            {
              rules: [
                { type: 'raw', value: 1500 },
                { type: 'match', pattern: '2000', matchEntireWord: true, matchCase: true },
                { type: 'match', pattern: '2500', matchEntireWord: true, matchCase: false },
              ],
              color: { type: 'colorCode', colorCode: '#00ff00' },
              touched: false,
            },
          ],
          colorMode: { type: 'categorical' },
        };

        const apiFormat = fromColorMappingLensStateToAPI(lensState);
        expect(apiFormat).toEqual({
          palette: SEMANTIC_PALETTE,
          mode: 'categorical',
          mapping: [
            {
              color: { type: 'color_code', value: '#ff0000' },
              values: [1000, 'CaseSensitive', 'lowercase_me'],
            },
            {
              color: { type: 'color_code', value: '#00ff00' },
              values: [1500, '2000', '2500'],
            },
          ],
        });

        const backToLensState = fromColorMappingAPIToLensState(apiFormat);
        expect(backToLensState).toEqual({
          colorMapping: {
            paletteId: SEMANTIC_PALETTE,
            assignments: [
              {
                rules: [
                  { type: 'raw', value: 1000 },
                  { type: 'raw', value: 'CaseSensitive' },
                  { type: 'raw', value: 'lowercase_me' },
                ],
                color: { type: 'colorCode', colorCode: '#ff0000' },
              },
              {
                rules: [
                  { type: 'raw', value: 1500 },
                  { type: 'raw', value: '2000' },
                  { type: 'raw', value: '2500' },
                ],
                color: { type: 'colorCode', colorCode: '#00ff00' },
              },
            ],
            specialAssignments: [{ color: { type: 'loop' }, rules: [{ type: 'other' }] }],
            colorMode: { type: 'categorical' },
          },
        });
      });
    });

    // Lens persists the raw cell value as the color rule value, which for ES|QL charts can be a boolean, `null`, or a
    // multi-value array, and for form-based range buckets can be a range key with an open (`null`) bound.
    describe('color assignment value types', () => {
      describe('categorical', () => {
        it('should round-trip boolean values', () => {
          const lensState: ColorMapping.Config = {
            paletteId: SEMANTIC_PALETTE,
            specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
            assignments: [
              {
                rules: [{ type: 'raw', value: true }],
                color: { type: 'categorical', paletteId: SEMANTIC_PALETTE, colorIndex: 0 },
              },
              {
                rules: [{ type: 'raw', value: false }],
                color: { type: 'categorical', paletteId: SEMANTIC_PALETTE, colorIndex: 1 },
              },
            ],
            colorMode: { type: 'categorical' },
          };

          const apiFormat = fromColorMappingLensStateToAPI(lensState);

          expect(apiFormat).toStrictEqual({
            palette: SEMANTIC_PALETTE,
            mode: 'categorical',
            mapping: [
              {
                color: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 0 },
                values: [true],
              },
              {
                color: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 1 },
                values: [false],
              },
            ],
          });

          expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
            colorMapping: lensState,
          });
        });

        it('should round-trip a `null` value', () => {
          const lensState: ColorMapping.Config = {
            paletteId: SEMANTIC_PALETTE,
            specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
            assignments: [
              {
                rules: [{ type: 'raw', value: null }],
                color: { type: 'categorical', paletteId: SEMANTIC_PALETTE, colorIndex: 0 },
              },
            ],
            colorMode: { type: 'categorical' },
          };

          const apiFormat = fromColorMappingLensStateToAPI(lensState);

          expect(apiFormat).toStrictEqual({
            palette: SEMANTIC_PALETTE,
            mode: 'categorical',
            mapping: [
              {
                color: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 0 },
                values: [null],
              },
            ],
          });

          expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
            colorMapping: lensState,
          });
        });

        it.each<[string, Array<string | number | boolean>]>([
          ['strings', ['a', 'b']],
          ['numbers', [1, 2]],
          ['booleans', [true, false]],
        ])('should round-trip a multi-value array of %s', (_, value) => {
          const lensState: ColorMapping.Config = {
            paletteId: SEMANTIC_PALETTE,
            specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
            assignments: [
              {
                rules: [{ type: 'raw', value }],
                color: { type: 'categorical', paletteId: SEMANTIC_PALETTE, colorIndex: 0 },
              },
            ],
            colorMode: { type: 'categorical' },
          };

          const apiFormat = fromColorMappingLensStateToAPI(lensState);

          expect(apiFormat).toStrictEqual({
            palette: SEMANTIC_PALETTE,
            mode: 'categorical',
            mapping: [
              {
                color: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 0 },
                values: [value],
              },
            ],
          });

          expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
            colorMapping: lensState,
          });
        });

        describe('range keys', () => {
          it('should round-trip an open-ended range key value', () => {
            const openEndedRangeKey = {
              type: 'rangeKey',
              from: 1000,
              to: null,
              ranges: [{ from: 1000, to: null, label: 'Large' }],
            };

            const lensState: ColorMapping.Config = {
              paletteId: SEMANTIC_PALETTE,
              specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
              assignments: [
                {
                  rules: [{ type: 'raw', value: openEndedRangeKey }],
                  color: { type: 'categorical', paletteId: SEMANTIC_PALETTE, colorIndex: 0 },
                },
              ],
              colorMode: { type: 'categorical' },
            };

            const apiFormat = fromColorMappingLensStateToAPI(lensState);

            expect(apiFormat).toStrictEqual({
              palette: SEMANTIC_PALETTE,
              mode: 'categorical',
              mapping: [
                {
                  color: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 0 },
                  values: [
                    { type: 'range_key', from: 1000, ranges: [{ from: 1000, label: 'Large' }] },
                  ],
                },
              ],
            });

            expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
              colorMapping: lensState,
            });
          });

          it('should round-trip an open-start range key value', () => {
            const openStartRangeKey = {
              type: 'rangeKey',
              from: null,
              to: 0,
              ranges: [{ from: null, to: 0, label: 'Negative' }],
            };

            const lensState: ColorMapping.Config = {
              paletteId: SEMANTIC_PALETTE,
              specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
              assignments: [
                {
                  rules: [{ type: 'raw', value: openStartRangeKey }],
                  color: { type: 'categorical', paletteId: SEMANTIC_PALETTE, colorIndex: 0 },
                },
              ],
              colorMode: { type: 'categorical' },
            };

            const apiFormat = fromColorMappingLensStateToAPI(lensState);

            expect(apiFormat).toStrictEqual({
              palette: SEMANTIC_PALETTE,
              mode: 'categorical',
              mapping: [
                {
                  color: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 0 },
                  values: [{ type: 'range_key', to: 0, ranges: [{ to: 0, label: 'Negative' }] }],
                },
              ],
            });

            expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
              colorMapping: lensState,
            });
          });

          it('should round-trip a fully open range key value', () => {
            const fullyOpenRangeKey = {
              type: 'rangeKey',
              from: null,
              to: null,
              ranges: [{ from: null, to: null, label: 'Full open' }],
            };

            const lensState: ColorMapping.Config = {
              paletteId: SEMANTIC_PALETTE,
              specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
              assignments: [
                {
                  rules: [{ type: 'raw', value: fullyOpenRangeKey }],
                  color: { type: 'categorical', paletteId: SEMANTIC_PALETTE, colorIndex: 0 },
                },
              ],
              colorMode: { type: 'categorical' },
            };

            const apiFormat = fromColorMappingLensStateToAPI(lensState);

            expect(apiFormat).toStrictEqual({
              palette: SEMANTIC_PALETTE,
              mode: 'categorical',
              mapping: [
                {
                  color: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 0 },
                  values: [{ type: 'range_key', ranges: [{ label: 'Full open' }] }],
                },
              ],
            });

            expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
              colorMapping: lensState,
            });
          });
        });
      });

      describe('gradient', () => {
        const COLOR_CODE = '#ff0000';

        it('should round-trip boolean values', () => {
          const lensState: ColorMapping.Config = {
            paletteId: SEMANTIC_PALETTE,
            specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
            assignments: [
              {
                rules: [{ type: 'raw', value: true }],
                color: { type: 'gradient' },
              },
              {
                rules: [{ type: 'raw', value: false }],
                color: { type: 'gradient' },
              },
            ],
            colorMode: {
              type: 'gradient',
              steps: [{ type: 'colorCode', colorCode: COLOR_CODE }],
              sort: 'asc',
            },
          };

          const apiFormat = fromColorMappingLensStateToAPI(lensState);

          expect(apiFormat).toStrictEqual({
            palette: SEMANTIC_PALETTE,
            mode: 'gradient',
            mapping: [{ values: [true] }, { values: [false] }],
            sort: 'asc',
            gradient: [{ type: 'color_code', value: COLOR_CODE }],
          });

          expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
            colorMapping: lensState,
          });
        });

        it('should round-trip a `null` value', () => {
          const lensState: ColorMapping.Config = {
            paletteId: SEMANTIC_PALETTE,
            specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
            assignments: [
              {
                rules: [{ type: 'raw', value: null }],
                color: { type: 'gradient' },
              },
            ],
            colorMode: {
              type: 'gradient',
              steps: [{ type: 'colorCode', colorCode: COLOR_CODE }],
              sort: 'asc',
            },
          };

          const apiFormat = fromColorMappingLensStateToAPI(lensState);

          expect(apiFormat).toStrictEqual({
            palette: SEMANTIC_PALETTE,
            mode: 'gradient',
            mapping: [{ values: [null] }],
            sort: 'asc',
            gradient: [{ type: 'color_code', value: COLOR_CODE }],
          });

          expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
            colorMapping: lensState,
          });
        });

        it.each<[string, Array<string | number | boolean>]>([
          ['strings', ['a', 'b']],
          ['numbers', [1, 2]],
          ['booleans', [true, false]],
        ])('should round-trip a multi-value array of %s', (_, value) => {
          const lensState: ColorMapping.Config = {
            paletteId: SEMANTIC_PALETTE,
            specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
            assignments: [
              {
                rules: [{ type: 'raw', value }],
                color: { type: 'gradient' },
              },
            ],
            colorMode: {
              type: 'gradient',
              steps: [{ type: 'colorCode', colorCode: COLOR_CODE }],
              sort: 'asc',
            },
          };

          const apiFormat = fromColorMappingLensStateToAPI(lensState);

          expect(apiFormat).toStrictEqual({
            palette: SEMANTIC_PALETTE,
            mode: 'gradient',
            mapping: [{ values: [value] }],
            sort: 'asc',
            gradient: [{ type: 'color_code', value: COLOR_CODE }],
          });

          expect(fromColorMappingAPIToLensState(apiFormat)).toStrictEqual({
            colorMapping: lensState,
          });
        });
      });
    });

    it('should maintain data integrity for gradient color mapping with mixed assignments', () => {
      const originalColorMapping: ColorMappingType = {
        palette: SEMANTIC_PALETTE,
        mode: 'gradient',
        mapping: [
          {
            values: ['value1', 'value2', 'value3'],
          },
          {
            values: ['value4', 'value5'],
          },
        ],
        gradient: [
          { type: 'color_code', value: '#ff0000' },
          { type: 'from_palette', index: 2, palette: 'no_default' },
        ],
        sort: 'asc',
        unassigned: { type: 'from_palette', palette: SEMANTIC_PALETTE, index: 2 },
      };

      const lensState = fromColorMappingAPIToLensState(originalColorMapping);
      expect(lensState).toBeDefined();
      expect('colorMapping' in lensState!).toBe(true);
      const backToAPI = fromColorMappingLensStateToAPI(
        (lensState as { colorMapping: ColorMapping.Config }).colorMapping
      );

      expect(backToAPI).toEqual(originalColorMapping);
    });
  });

  describe('color type guards', () => {
    const namedPalette: ColorByValueType = {
      type: 'distributed_palette',
      palette: 'status',
    };
    const absoluteColor: ColorByValueType = {
      type: 'dynamic',
      range: 'absolute',
      steps: [{ color: 'red', lt: 50 }],
    };
    const percentageColor: ColorByValueType = {
      type: 'dynamic',
      range: 'percentage',
      steps: [{ color: 'red', lt: 50 }],
    };

    describe('isColorByValuePalette', () => {
      it('should be true only for a named palette', () => {
        expect(isColorByValuePalette(namedPalette)).toBe(true);
        expect(isColorByValuePalette(absoluteColor)).toBe(false);
        expect(isColorByValuePalette(percentageColor)).toBe(false);
        expect(isColorByValuePalette(undefined)).toBe(false);
      });
    });

    describe('isColorByValueAbsolute', () => {
      it('should be false for named palette', () => {
        expect(isColorByValueAbsolute(namedPalette)).toBe(false);
      });

      it('should be true for absolute color by value and false for percentage', () => {
        expect(isColorByValueAbsolute(absoluteColor)).toBe(true);
        expect(isColorByValueAbsolute(percentageColor)).toBe(false);
      });

      it('should be false for undefined', () => {
        expect(isColorByValueAbsolute(undefined)).toBe(false);
      });
    });
  });

  describe('getSingleValuePercentColor', () => {
    const customPalette = (
      continuity: CustomPaletteParams['continuity'],
      rangeMax: number | undefined = undefined
    ): PaletteOutput<CustomPaletteParams> => ({
      type: 'palette',
      name: 'custom',
      params: {
        name: 'custom',
        rangeType: 'percent',
        rangeMin: 0,
        rangeMax,
        continuity,
        stops: [
          { color: 'red', stop: 30 },
          { color: 'green', stop: 70 },
          { color: 'blue', stop: 100 },
        ],
        colorStops: [
          { color: 'red', stop: 0 },
          { color: 'green', stop: 30 },
          { color: 'blue', stop: 70 },
        ],
      },
    });

    it('returns the color of the band that contains 50%', () => {
      expect(getSingleValuePercentColor(customPalette('above'))).toBe('green');
    });

    it('treats a band boundary at 50% as the start of the next band', () => {
      const palette = customPalette('above');
      palette.params!.stops = [
        { color: 'red', stop: 50 },
        { color: 'green', stop: 100 },
      ];
      palette.params!.colorStops = [
        { color: 'red', stop: 0 },
        { color: 'green', stop: 50 },
      ];

      expect(getSingleValuePercentColor(palette)).toBe('green');
    });

    it('returns the edge color when the band is open towards 50%', () => {
      const palette = customPalette('all');
      palette.params!.stops = [{ color: 'red', stop: 20 }];
      palette.params!.colorStops = [{ color: 'red', stop: 0 }];

      expect(getSingleValuePercentColor(palette)).toBe('red');
    });

    it('returns undefined when 50% falls outside every band', () => {
      const palette = customPalette('none', 40);
      palette.params!.stops = [{ color: 'red', stop: 40 }];
      palette.params!.colorStops = [{ color: 'red', stop: 0 }];

      expect(getSingleValuePercentColor(palette)).toBeUndefined();
    });

    describe('named palette', () => {
      const namedPalette = (name: string, steps: number): PaletteOutput<CustomPaletteParams> => ({
        type: 'palette',
        name,
        params: { name, rangeType: 'percent', steps },
      });

      it('returns the middle band color of three uniform bands', () => {
        const colors = getPalettes(false).get('status').colors(3);

        expect(getSingleValuePercentColor(namedPalette('status', 3))).toBe(colors[1]);
      });

      it('keeps a value on a band boundary in the lower band, like the runtime', () => {
        const colors = getPalettes(false).get('temperature').colors(4);

        expect(getSingleValuePercentColor(namedPalette('temperature', 4))).toBe(colors[1]);
      });

      it('uses the first band when two bands split the range at 50%', () => {
        const colors = getPalettes(false).get('status').colors(2);

        expect(getSingleValuePercentColor(namedPalette('status', 2))).toBe(colors[0]);
      });

      it('returns undefined for an unknown palette id', () => {
        expect(getSingleValuePercentColor(namedPalette('not_a_palette', 3))).toBeUndefined();
      });
    });

    it('returns undefined without a palette', () => {
      expect(getSingleValuePercentColor(undefined)).toBeUndefined();
    });
  });
});
