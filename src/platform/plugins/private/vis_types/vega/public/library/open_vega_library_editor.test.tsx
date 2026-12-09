/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactElement } from 'react';
import { coreMock } from '@kbn/core/public/mocks';
import { openLazyFlyout, openLazySystemFlyout } from '@kbn/presentation-util';
import type { VegaPluginStartDependencies } from '../plugin';
import { openVegaLibraryEditor } from './open_vega_library_editor';
import type { VegaLibraryEditor } from './vega_library_editor';

type EditorProps = React.ComponentProps<typeof VegaLibraryEditor>;

jest.mock('@kbn/presentation-util', () => ({
  openLazyFlyout: jest.fn(),
  openLazySystemFlyout: jest.fn(),
}));
jest.mock('../lib/get_default_data_view', () => ({
  getDefaultDataView: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./legacy_vega_visualization_client', () => ({
  getLegacyVegaVisualization: jest.fn().mockResolvedValue({
    title: 'Traffic chart',
    spec: { format: 'hjson', value: '{ mark: point }' },
  }),
}));
jest.mock('./vega_library_client', () => ({
  createVegaLibraryClient: () => ({
    get: jest.fn().mockResolvedValue({
      data: { title: 'My chart', spec: { format: 'hjson', value: '{ mark: point }' } },
    }),
  }),
}));

const deps = {
  dataViews: {},
  unifiedSearch: { ui: { SearchBar: jest.fn() } },
} as unknown as Pick<
  VegaPluginStartDependencies,
  'dataViews' | 'unifiedSearch' | 'savedObjectsTaggingOss'
>;
const panel = { parentApi: {}, uuid: 'panel-1', onPreview: jest.fn() };

/** Opens the editor and returns the props it renders with. */
const getEditorProps = async (
  target: { id: string } | { legacyId: string },
  { withPanel, canSave = true }: { withPanel: boolean; canSave?: boolean }
): Promise<EditorProps> => {
  const core = coreMock.createStart();
  core.application.capabilities = {
    ...core.application.capabilities,
    visualize_v2: { save: canSave },
  };
  let content: Promise<ReactElement<EditorProps>> | undefined;
  const open = ({ loadContent }: { loadContent: Function }) => {
    content = loadContent({ closeFlyout: jest.fn(), ariaLabelledBy: 'title' });
    return { onClose: Promise.resolve() };
  };
  jest.mocked(openLazyFlyout).mockImplementation(open as unknown as typeof openLazyFlyout);
  jest
    .mocked(openLazySystemFlyout)
    .mockImplementation(open as unknown as typeof openLazySystemFlyout);

  await openVegaLibraryEditor({ core, deps, ...target, ...(withPanel && { panel }) });
  if (!content) throw new Error('The editor did not open');
  return (await content).props;
};

describe('openVegaLibraryEditor', () => {
  it('offers Save as new for a legacy Vega visualization in a panel', async () => {
    const props = await getEditorProps({ legacyId: 'legacy-vis' }, { withPanel: true });

    expect(props.item).toEqual(expect.objectContaining({ id: 'legacy-vis', isLegacy: true }));
    expect(props.allowSaveAsNew).toBe(true);
  });

  it('offers no Save as new for a Vega library item in a panel', async () => {
    const props = await getEditorProps({ id: 'item-1' }, { withPanel: true });

    expect(props.allowSaveAsNew).toBe(false);
  });

  it('offers Save as new for a Vega library item in the library', async () => {
    const props = await getEditorProps({ id: 'item-1' }, { withPanel: false });

    expect(props.allowSaveAsNew).toBe(true);
  });

  it('opens a legacy Vega visualization in the library like a library item, with Save as new', async () => {
    const props = await getEditorProps({ legacyId: 'legacy-vis' }, { withPanel: false });

    expect(props.item).toEqual(expect.objectContaining({ id: 'legacy-vis', isLegacy: true }));
    expect(props.allowSaveAsNew).toBe(true);
    expect(props.onPreview).toBeUndefined();
  });

  it.each([true, false])(
    'lets the user save and create library items when the Visualize feature allows saving: %s',
    async (canSave) => {
      const props = await getEditorProps({ legacyId: 'legacy-vis' }, { withPanel: true, canSave });

      expect(props.canSave).toBe(canSave);
      expect(props.canCreate).toBe(canSave);
    }
  );
});
