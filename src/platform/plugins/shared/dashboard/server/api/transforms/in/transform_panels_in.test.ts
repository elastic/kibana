/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod';
import { transformPanelsIn } from './transform_panels_in';

jest.mock('uuid', () => ({
  v4: jest.fn(() => 'mock-uuid'),
}));

describe('transformPanelsIn', () => {
  it('should split panels into panelsJSON and sections', () => {
    const panels = [
      {
        config: {
          content: 'Markdown panel outside sections',
        },
        grid: {
          h: 15,
          w: 24,
          x: 0,
          y: 0,
        },
        type: 'DASHBOARD_MARKDOWN',
        id: '2e814ac0-33c2-4676-9d29-e1f868cddebd',
      },
      {
        collapsed: true,
        grid: {
          y: 15,
        },
        panels: [
          {
            config: {
              content: 'Markdown panel inside section 1',
            },
            grid: {
              h: 15,
              w: 24,
              x: 0,
              y: 0,
            },
            type: 'DASHBOARD_MARKDOWN',
            id: 'd724d87b-2256-4c8b-8aa3-55bc0b8881c6',
          },
        ],
        title: 'Section 1',
        id: 'bcebc09a-270f-42ef-8d45-daf5f5f4f511',
      },
    ];
    const { panelsJSON, sections } = transformPanelsIn(panels);
    expect(JSON.parse(panelsJSON)).toMatchInlineSnapshot(`
      Array [
        Object {
          "embeddableConfig": Object {
            "content": "Markdown panel outside sections",
          },
          "gridData": Object {
            "h": 15,
            "i": "2e814ac0-33c2-4676-9d29-e1f868cddebd",
            "w": 24,
            "x": 0,
            "y": 0,
          },
          "panelIndex": "2e814ac0-33c2-4676-9d29-e1f868cddebd",
          "type": "DASHBOARD_MARKDOWN",
        },
        Object {
          "embeddableConfig": Object {
            "content": "Markdown panel inside section 1",
          },
          "gridData": Object {
            "h": 15,
            "i": "d724d87b-2256-4c8b-8aa3-55bc0b8881c6",
            "sectionId": "bcebc09a-270f-42ef-8d45-daf5f5f4f511",
            "w": 24,
            "x": 0,
            "y": 0,
          },
          "panelIndex": "d724d87b-2256-4c8b-8aa3-55bc0b8881c6",
          "type": "DASHBOARD_MARKDOWN",
        },
      ]
    `);
    expect(sections).toMatchInlineSnapshot(`
      Array [
        Object {
          "collapsed": true,
          "gridData": Object {
            "i": "bcebc09a-270f-42ef-8d45-daf5f5f4f511",
            "y": 15,
          },
          "title": "Section 1",
        },
      ]
    `);
  });

  describe('validation', () => {
    const TEST_EMBEDDABLE_TYPE = 'test';
    const TestEmbeddableSchema = z.object({
      lessThan10: z.number().max(10),
    });

    beforeAll(() => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      require('../../../kibana_services').embeddableService = {
        getTransforms: () => ({ schema: TestEmbeddableSchema }),
      };
    });

    it('should throw badRequest error when panel config fails validation', () => {
      const panels = [
        {
          config: {
            lessThan10: 11, // 11 is greater then 10 so validation should fail
          },
          grid: {
            h: 15,
            w: 24,
            x: 0,
            y: 0,
          },
          type: TEST_EMBEDDABLE_TYPE,
          id: 'panel1',
        },
      ];
      expect(() => transformPanelsIn(panels, true)).toThrowErrorMatchingInlineSnapshot(
        `"Unable to transform 1 panels"`
      );
    });

    it('should not throw when panel config passes validation', () => {
      const panels = [
        {
          config: {
            lessThan10: 7, // 7 is less then 10 so validation should pass
          },
          grid: {
            h: 15,
            w: 24,
            x: 0,
            y: 0,
          },
          type: TEST_EMBEDDABLE_TYPE,
        },
      ];
      const { panelsJSON } = transformPanelsIn(panels);
      expect(JSON.parse(panelsJSON)[0].embeddableConfig).toMatchInlineSnapshot(`
        Object {
          "lessThan10": 7,
        }
      `);
    });
  });

  describe('panel to store', () => {
    const sourceSchema = z.object({ legacy: z.string() }).strict();
    const targetSchema = z.object({ title: z.string().max(10) }).strict();
    const getPanelToStore = jest.fn();
    const grid = { h: 15, w: 24, x: 0, y: 0 };

    beforeAll(() => {
      // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
      require('../../../kibana_services').embeddableService = {
        getTransforms: (type: string) => {
          if (type === 'source') {
            return {
              schema: sourceSchema,
              getPanelToStore,
              transformIn: (config: object) => ({ state: { ...config, fromSource: true } }),
            };
          }
          if (type === 'target') {
            return {
              schema: targetSchema,
              transformIn: (config: { title: string }) => ({
                state: { storedTitle: config.title },
                references: [{ name: 'ref', type: 'target-so', id: 'target-id' }],
              }),
            };
          }
        },
      };
    });

    beforeEach(() => {
      getPanelToStore.mockReset();
    });

    const requestTypes: Array<[string, boolean]> = [
      ['public', false],
      ['Dashboard app', true],
    ];

    it.each(requestTypes)(
      'stores the returned panel as its own type, under the same id and grid (%s request)',
      (_, isDashboardAppRequest) => {
        getPanelToStore.mockReturnValue({ type: 'target', config: { title: 'Stored' } });
        const config = { legacy: 'x' };

        const { panelsJSON, references } = transformPanelsIn(
          [{ type: 'source', config, grid, id: 'panel-1' }],
          isDashboardAppRequest
        );

        expect(getPanelToStore).toHaveBeenCalledWith(config);
        expect(JSON.parse(panelsJSON)).toEqual([
          {
            type: 'target',
            embeddableConfig: { storedTitle: 'Stored' },
            panelIndex: 'panel-1',
            gridData: { ...grid, i: 'panel-1' },
          },
        ]);
        expect(references).toEqual([{ name: 'panel-1:ref', type: 'target-so', id: 'target-id' }]);
      }
    );

    it('runs before the Dashboard app handler validates the panel', () => {
      getPanelToStore.mockReturnValue({ type: 'target', config: { title: 'Stored' } });

      const { panelsJSON } = transformPanelsIn(
        [{ type: 'source', config: { not: 'valid for source' }, grid }],
        true
      );

      expect(JSON.parse(panelsJSON)).toEqual([expect.objectContaining({ type: 'target' })]);
    });

    it.each(requestTypes)(
      'validates the returned panel with its own schema (%s request)',
      (_, isDashboardAppRequest) => {
        getPanelToStore.mockReturnValue({ type: 'target', config: { title: 'Much too long' } });

        expect(() =>
          transformPanelsIn(
            [{ type: 'source', config: { legacy: 'x' }, grid }],
            isDashboardAppRequest
          )
        ).toThrow('Unable to transform 1 panels');
      }
    );

    it('stores the panel as it is when nothing is returned', () => {
      getPanelToStore.mockReturnValue(undefined);

      const { panelsJSON } = transformPanelsIn(
        [{ type: 'source', config: { legacy: 'x' }, grid, id: 'panel-1' }],
        true
      );

      expect(JSON.parse(panelsJSON)).toEqual([
        expect.objectContaining({
          type: 'source',
          embeddableConfig: { legacy: 'x', fromSource: true },
        }),
      ]);
    });

    it('stores the returned panel for panels in sections', () => {
      getPanelToStore.mockReturnValue({ type: 'target', config: { title: 'Stored' } });

      const { panelsJSON } = transformPanelsIn([
        {
          title: 'Section',
          collapsed: false,
          grid: { y: 0 },
          id: 'section-1',
          panels: [{ type: 'source', config: { legacy: 'x' }, grid, id: 'panel-1' }],
        },
      ]);

      expect(JSON.parse(panelsJSON)).toEqual([
        expect.objectContaining({
          type: 'target',
          gridData: { ...grid, i: 'panel-1', sectionId: 'section-1' },
        }),
      ]);
    });
  });
});
