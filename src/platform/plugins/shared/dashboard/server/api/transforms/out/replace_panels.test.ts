/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { replacePanels } from './replace_panels';

const mockGetTransforms = jest.fn();
jest.mock('../../../kibana_services', () => ({
  embeddableService: { getTransforms: (type: string) => mockGetTransforms(type) },
}));

beforeEach(() => {
  mockGetTransforms.mockReset();
});

const grid = { x: 0, y: 0, w: 10, h: 10 };
const sourcePanel = { id: 'panel-1', type: 'source', grid, config: { foo: 'bar' } };
const otherPanel = { id: 'panel-2', type: 'other', grid, config: { untouched: true } };

const throwingSchema = {
  parse: () => {
    throw new Error('schema changed since this version');
  },
};

const registerTransforms = (getReplacementPanel: jest.Mock | (() => unknown)) =>
  mockGetTransforms.mockImplementation((type: string) => {
    if (type === 'source') return { schema: throwingSchema, getReplacementPanel };
    if (type === 'target') {
      return { schema: { parse: (config: object) => ({ ...config, defaulted: true }) } };
    }
    // a schema that rejects stored panels must not drop panels that were not replaced
    if (type === 'other') return { schema: throwingSchema };
  });

const replace = (panels: unknown[], savedObjectsClient = savedObjectsClientMock.create()) =>
  replacePanels(panels as DashboardState['panels'], {
    isDashboardAppRequest: true,
    savedObjectsClient,
  });

describe('replacePanels', () => {
  it('replaces panels and validates each replacement with its target schema', async () => {
    const getReplacementPanel = jest
      .fn()
      .mockResolvedValue({ type: 'target', config: { migrated: true } });
    registerTransforms(getReplacementPanel);
    const savedObjectsClient = savedObjectsClientMock.create();

    expect(await replace([sourcePanel, otherPanel], savedObjectsClient)).toEqual({
      panels: [
        { id: 'panel-1', type: 'target', grid, config: { migrated: true, defaulted: true } },
        otherPanel,
      ],
      warnings: [],
    });
    expect(getReplacementPanel).toHaveBeenCalledWith({ foo: 'bar' }, { savedObjectsClient });
  });

  it('replaces panels in sections', async () => {
    registerTransforms(async () => ({ type: 'target', config: { migrated: true } }));
    const section = { id: 'section-1', title: 'Section', collapsed: false, grid: { y: 0 } };

    expect(await replace([{ ...section, panels: [sourcePanel, otherPanel] }])).toEqual({
      panels: [
        {
          ...section,
          panels: [
            { id: 'panel-1', type: 'target', grid, config: { migrated: true, defaulted: true } },
            otherPanel,
          ],
        },
      ],
      warnings: [],
    });
  });

  it('keeps a panel as it is when its hook returns nothing', async () => {
    registerTransforms(async () => undefined);

    expect(await replace([sourcePanel])).toEqual({ panels: [sourcePanel], warnings: [] });
  });

  it('drops a panel with a warning when its hook throws', async () => {
    registerTransforms(async () => {
      throw new Error('read failed');
    });

    expect(await replace([sourcePanel, otherPanel])).toEqual({
      panels: [otherPanel],
      warnings: [
        {
          type: 'dropped_panel',
          panel_type: 'source',
          panel_config: { foo: 'bar' },
          message: 'Unable to replace panel. Error: read failed',
        },
      ],
    });
  });

  it('drops a panel with a warning when its replacement fails the target schema', async () => {
    mockGetTransforms.mockImplementation((type: string) =>
      type === 'source'
        ? { getReplacementPanel: () => ({ type: 'target', config: {} }) }
        : { schema: throwingSchema }
    );

    expect(await replace([sourcePanel])).toEqual({
      panels: [],
      warnings: [
        expect.objectContaining({
          type: 'dropped_panel',
          panel_type: 'source',
          message: 'Unable to replace panel. Error: schema changed since this version',
        }),
      ],
    });
  });

  it('uses the Dashboard app Lens transforms for Lens panels', async () => {
    const getReplacementPanel = jest.fn();
    mockGetTransforms.mockImplementation((type: string) =>
      type === 'lens-dashboard-app' ? { getReplacementPanel } : undefined
    );
    const lensPanel = { id: 'lens', type: 'vis', grid, config: { attributes: {} } };

    expect(await replace([lensPanel])).toEqual({ panels: [lensPanel], warnings: [] });
    expect(getReplacementPanel).toHaveBeenCalledWith({ attributes: {} }, expect.anything());
  });
});
