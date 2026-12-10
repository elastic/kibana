/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod';
import type { PanelReplacement } from '@kbn/embeddable-plugin/server';
import * as kibanaServices from '../../../kibana_services';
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
});

describe('transformPanelsIn with a panel to save', () => {
  const grid = { h: 15, w: 24, x: 0, y: 0 };
  const sourceSchema = z.object({ content: z.string() }).strict();
  const targetSchema = z.object({ stored: z.string() }).strict();
  const getPanelToSave = jest.fn((config: { legacy_id?: string }): PanelReplacement | undefined =>
    config.legacy_id ? { type: 'target', config: { stored: config.legacy_id } } : undefined
  );
  const registry: Record<string, object> = {
    source: { schema: sourceSchema, getPanelToSave },
    target: {
      schema: targetSchema,
      transformIn: ({ stored }: { stored: string }) => ({
        state: { storedRef: 'ref' },
        references: [{ name: 'ref', type: 'target-so', id: stored }],
      }),
    },
  };

  beforeAll(() => {
    Object.assign(kibanaServices, {
      embeddableService: { getTransforms: (type: string) => registry[type] },
    });
  });

  beforeEach(() => getPanelToSave.mockClear());

  it('stores the panel to save in place of the panel, before validating it, with the same id and grid', () => {
    const { panelsJSON, references } = transformPanelsIn(
      [{ type: 'source', id: 'panel-1', grid, config: { legacy_id: 'so-1' } }],
      true
    );

    expect(JSON.parse(panelsJSON)).toEqual([
      {
        type: 'target',
        panelIndex: 'panel-1',
        gridData: { ...grid, i: 'panel-1' },
        embeddableConfig: { storedRef: 'ref' },
      },
    ]);
    expect(references).toEqual([{ name: 'panel-1:ref', type: 'target-so', id: 'so-1' }]);
  });

  it('stores the panel to save of a panel in a section in that section', () => {
    const { panelsJSON } = transformPanelsIn(
      [
        {
          id: 'section-1',
          title: 'Section',
          collapsed: false,
          grid: { y: 0 },
          panels: [{ type: 'source', id: 'panel-1', grid, config: { legacy_id: 'so-1' } }],
        },
      ],
      true
    );

    expect(JSON.parse(panelsJSON)[0]).toMatchObject({
      type: 'target',
      gridData: { sectionId: 'section-1', i: 'panel-1' },
    });
  });

  it('validates the panel to save with its own type schema', () => {
    getPanelToSave.mockReturnValueOnce({ type: 'target', config: { stored: 1 } });

    expect(() =>
      transformPanelsIn(
        [{ type: 'source', id: 'panel-1', grid, config: { legacy_id: 'so-1' } }],
        true
      )
    ).toThrow('Unable to transform 1 panels');
  });

  it('stores the panel unchanged when there is no panel to save', () => {
    const { panelsJSON } = transformPanelsIn(
      [{ type: 'source', id: 'panel-1', grid, config: { content: 'text' } }],
      true
    );

    expect(JSON.parse(panelsJSON)[0]).toMatchObject({
      type: 'source',
      embeddableConfig: { content: 'text' },
    });
  });

  it('does not ask for a panel to save outside Dashboard app requests', () => {
    transformPanelsIn([{ type: 'source', id: 'panel-1', grid, config: { content: 'text' } }]);

    expect(getPanelToSave).not.toHaveBeenCalled();
  });
});
