/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { getDashboardStateSchema } from '../../dashboard_state_schemas';
import { transformPanelsOut } from './transform_panels_out';

const mockGetTransforms = jest.fn();

beforeAll(() => {
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  require('../../../kibana_services').embeddableService = {
    getTransforms: mockGetTransforms,
    getAllEmbeddableSchemas: jest.fn().mockReturnValue({}),
  };
});

beforeEach(() => {
  mockGetTransforms.mockReset();
});

describe('transformPanelsOut', () => {
  it('should drop panels with missing sectionId', async () => {
    const panelsJSON = JSON.stringify([
      {
        type: 'DASHBOARD_MARKDOWN',
        embeddableConfig: { content: 'Orphaned panel' },
        panelIndex: 'panel-1',
        gridData: {
          h: 15,
          i: 'panel-1',
          w: 24,
          x: 0,
          y: 0,
          sectionId: 'nonexistent-section',
        },
      },
    ]);

    expect(await transformPanelsOut(panelsJSON, [], [])).toMatchInlineSnapshot(`
      Object {
        "panels": Array [],
        "warnings": Array [
          Object {
            "message": "Panel references non-existent section 'nonexistent-section'",
            "panel_config": Object {
              "content": "Orphaned panel",
            },
            "panel_type": "markdown",
            "type": "dropped_panel",
          },
        ],
      }
    `);
  });

  it('should drop panel when panel transform throws', async () => {
    mockGetTransforms.mockImplementation((type: string) => {
      return {
        transformOut: () => {
          throw new Error('Simulated panel transform error');
        },
      };
    });

    const panelsJSON = JSON.stringify([
      {
        type: 'test',
        embeddableConfig: { foo: '1' },
        panelIndex: 'panel-1',
        gridData: {
          h: 15,
          w: 24,
          x: 0,
          y: 0,
        },
      },
    ]);

    expect(await transformPanelsOut(panelsJSON, [], [])).toMatchInlineSnapshot(`
      Object {
        "panels": Array [],
        "warnings": Array [
          Object {
            "message": "Unable to transform panel config. Error: Simulated panel transform error",
            "panel_config": Object {
              "foo": "1",
            },
            "panel_references": Array [],
            "panel_type": "test",
            "type": "dropped_panel",
          },
        ],
      }
    `);
  });

  it('should drop invalid panels', async () => {
    mockGetTransforms.mockImplementation((type: string) => {
      if (type === 'DASHBOARD_MARKDOWN') {
        return {
          title: 'markdown',
          transformOut: jest.fn().mockImplementation((val) => val), // just pass the value through
          schema: {
            parse: jest.fn().mockImplementation((val) => val),
          },
        };
      }
      if (type === 'invalidPanel') {
        return {
          title: 'invalid',
          schema: {
            parse: jest.fn().mockImplementation(() => {
              throw new Error('Boo!');
            }),
          },
        };
      }
    });

    const panelsJSON = JSON.stringify([
      {
        type: 'DASHBOARD_MARKDOWN',
        embeddableConfig: { content: 'Markdown panel content' },
        panelIndex: 'panel-1',
        gridData: {
          h: 15,
          i: 'panel-1',
          w: 24,
          x: 0,
          y: 0,
        },
      },
      {
        type: 'invalidPanel',
        embeddableConfig: { invalid: true },
        panelIndex: 'panel-2',
        gridData: {
          h: 15,
          i: 'panel-2',
          w: 24,
          x: 24,
          y: 0,
        },
      },
    ]);

    expect(await transformPanelsOut(panelsJSON, [], [])).toMatchInlineSnapshot(`
      Object {
        "panels": Array [
          Object {
            "config": Object {
              "content": "Markdown panel content",
            },
            "grid": Object {
              "h": 15,
              "w": 24,
              "x": 0,
              "y": 0,
            },
            "id": "panel-1",
            "type": "markdown",
          },
        ],
        "warnings": Array [
          Object {
            "message": "Unable to transform panel config. Error: Boo!",
            "panel_config": Object {
              "invalid": true,
            },
            "panel_references": Array [],
            "panel_type": "invalidPanel",
            "type": "dropped_panel",
          },
        ],
      }
    `);
  });

  it('should combine panelsJSON and sections', async () => {
    const panelsJSON =
      '[{"type":"DASHBOARD_MARKDOWN","embeddableConfig":{"content":"Markdown panel outside sections"},"panelIndex":"2e814ac0-33c2-4676-9d29-e1f868cddebd","gridData":{"h":15,"i":"2e814ac0-33c2-4676-9d29-e1f868cddebd","w":24,"x":0,"y":0}},{"type":"DASHBOARD_MARKDOWN","embeddableConfig":{"content":"Markdown panel inside section 1"},"panelIndex":"d724d87b-2256-4c8b-8aa3-55bc0b8881c6","gridData":{"h":15,"i":"d724d87b-2256-4c8b-8aa3-55bc0b8881c6","w":24,"x":0,"y":0,"sectionId":"bcebc09a-270f-42ef-8d45-daf5f5f4f511"}}]';
    const sections = [
      {
        collapsed: true,
        title: 'Section 1',
        gridData: {
          i: 'bcebc09a-270f-42ef-8d45-daf5f5f4f511',
          y: 15,
        },
      },
    ];
    const panelsOut = await transformPanelsOut(panelsJSON, sections, []);
    getDashboardStateSchema(true).parse({ title: 'My dashboard', panels: panelsOut.panels });
    expect(panelsOut).toMatchInlineSnapshot(`
      Object {
        "panels": Array [
          Object {
            "config": Object {
              "content": "Markdown panel outside sections",
            },
            "grid": Object {
              "h": 15,
              "w": 24,
              "x": 0,
              "y": 0,
            },
            "id": "2e814ac0-33c2-4676-9d29-e1f868cddebd",
            "type": "markdown",
          },
          Object {
            "collapsed": true,
            "grid": Object {
              "y": 15,
            },
            "id": "bcebc09a-270f-42ef-8d45-daf5f5f4f511",
            "panels": Array [
              Object {
                "config": Object {
                  "content": "Markdown panel inside section 1",
                },
                "grid": Object {
                  "h": 15,
                  "w": 24,
                  "x": 0,
                  "y": 0,
                },
                "id": "d724d87b-2256-4c8b-8aa3-55bc0b8881c6",
                "type": "markdown",
              },
            ],
            "title": "Section 1",
          },
        ],
        "warnings": Array [],
      }
    `);
  });

  describe('panel type migrations', () => {
    const passThroughSchema = { parse: (config: unknown) => config };
    const panelsJSON = JSON.stringify([
      {
        type: 'source',
        embeddableConfig: { foo: 'bar' },
        panelIndex: 'panel-1',
        gridData: { h: 10, i: 'panel-1', w: 10, x: 0, y: 0 },
      },
    ]);

    const mockSourceGetReplacementPanel = (getReplacementPanel: jest.Mock | (() => unknown)) =>
      mockGetTransforms.mockImplementation((type: string) => {
        if (type === 'source') return { schema: passThroughSchema, getReplacementPanel };
        if (type === 'target') return { schema: passThroughSchema };
        return undefined;
      });

    it('replaces type and config when a migration succeeds', async () => {
      const getReplacementPanel = jest
        .fn()
        .mockReturnValue({ type: 'target', config: { migrated: true } });
      mockSourceGetReplacementPanel(getReplacementPanel);

      expect(await transformPanelsOut(panelsJSON, [], [], { replacementPanelContext: {} })).toEqual(
        {
          panels: [
            {
              config: { migrated: true },
              grid: { h: 10, w: 10, x: 0, y: 0 },
              id: 'panel-1',
              type: 'target',
            },
          ],
          warnings: [],
        }
      );
      expect(getReplacementPanel).toHaveBeenCalledWith({ foo: 'bar' }, {});
    });

    it('does not replace panels without panel replacement options', async () => {
      const getReplacementPanel = jest.fn();
      mockSourceGetReplacementPanel(getReplacementPanel);

      const result = await transformPanelsOut(panelsJSON, [], []);
      expect(getReplacementPanel).not.toHaveBeenCalled();
      expect(result.panels).toEqual([expect.objectContaining({ type: 'source' })]);
    });

    it('keeps a panel unchanged when the migration returns undefined', async () => {
      mockSourceGetReplacementPanel(() => undefined);

      const result = await transformPanelsOut(panelsJSON, [], [], { replacementPanelContext: {} });
      expect(result.panels).toEqual([
        expect.objectContaining({ type: 'source', config: { foo: 'bar' } }),
      ]);
      expect(result.warnings).toEqual([]);
    });

    it('drops a panel when the migration throws', async () => {
      mockSourceGetReplacementPanel(() => {
        throw new Error('migration failed');
      });

      expect(await transformPanelsOut(panelsJSON, [], [], { replacementPanelContext: {} })).toEqual(
        {
          panels: [],
          warnings: [
            {
              type: 'dropped_panel',
              panel_type: 'source',
              panel_config: { foo: 'bar' },
              panel_references: [],
              message: 'Unable to transform panel config. Error: migration failed',
            },
          ],
        }
      );
    });

    it('drops a migrated panel when target schema validation fails', async () => {
      mockGetTransforms.mockImplementation((type: string) =>
        type === 'target'
          ? {
              schema: {
                parse: () => {
                  throw new Error('Target schema failure');
                },
              },
            }
          : {
              schema: passThroughSchema,
              getReplacementPanel: () => ({ type: 'target', config: { migrated: true } }),
            }
      );

      const result = await transformPanelsOut(panelsJSON, [], [], { replacementPanelContext: {} });
      expect(result.panels).toEqual([]);
      expect(result.warnings).toEqual([
        expect.objectContaining({
          message: 'Unable to transform panel config. Error: Target schema failure',
        }),
      ]);
    });

    it('awaits an async replacement and validates it with the target schema', async () => {
      mockGetTransforms.mockImplementation((type: string) => {
        if (type === 'source') {
          return {
            schema: passThroughSchema,
            getReplacementPanel: async () => ({ type: 'target', config: { migrated: true } }),
          };
        }
        if (type === 'target') {
          return { schema: { parse: (config: object) => ({ ...config, defaulted: true }) } };
        }
      });

      expect(await transformPanelsOut(panelsJSON, [], [], { replacementPanelContext: {} })).toEqual(
        {
          panels: [
            {
              config: { migrated: true, defaulted: true },
              grid: { h: 10, w: 10, x: 0, y: 0 },
              id: 'panel-1',
              type: 'target',
            },
          ],
          warnings: [],
        }
      );
    });

    it('drops a panel when an async replacement rejects', async () => {
      mockSourceGetReplacementPanel(async () => {
        throw new Error('read failed');
      });

      const result = await transformPanelsOut(panelsJSON, [], [], { replacementPanelContext: {} });
      expect(result.panels).toEqual([]);
      expect(result.warnings).toEqual([
        expect.objectContaining({
          type: 'dropped_panel',
          message: 'Unable to transform panel config. Error: read failed',
        }),
      ]);
    });

    it('passes the saved objects client to the replacement', async () => {
      const getReplacementPanel = jest.fn().mockResolvedValue(undefined);
      mockSourceGetReplacementPanel(getReplacementPanel);
      const savedObjectsClient = savedObjectsClientMock.create();

      await transformPanelsOut(panelsJSON, [], [], {
        replacementPanelContext: { savedObjectsClient },
      });
      expect(getReplacementPanel).toHaveBeenCalledWith({ foo: 'bar' }, { savedObjectsClient });
    });

    it('replaces panels in sections', async () => {
      mockSourceGetReplacementPanel(async () => ({ type: 'target', config: { migrated: true } }));
      const sectionPanelsJSON = JSON.stringify([
        {
          type: 'source',
          embeddableConfig: { foo: 'bar' },
          panelIndex: 'panel-1',
          gridData: { h: 10, i: 'panel-1', w: 10, x: 0, y: 0, sectionId: 'section-1' },
        },
      ]);
      const sections = [{ title: 'Section', gridData: { i: 'section-1', y: 0 } }];

      const { panels } = await transformPanelsOut(sectionPanelsJSON, sections, [], {
        replacementPanelContext: {},
      });
      expect(panels).toEqual([
        expect.objectContaining({
          id: 'section-1',
          panels: [expect.objectContaining({ type: 'target', config: { migrated: true } })],
        }),
      ]);
    });

    it('keeps a migrated panel without validation when the target type has no schema', async () => {
      mockSourceGetReplacementPanel(() => ({ type: 'unregistered', config: { migrated: true } }));

      const result = await transformPanelsOut(panelsJSON, [], [], { replacementPanelContext: {} });
      expect(result.panels).toEqual([
        expect.objectContaining({ type: 'unregistered', config: { migrated: true } }),
      ]);
      expect(result.warnings).toEqual([]);
    });
  });
});
