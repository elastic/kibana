/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import type { TimeRange } from '@kbn/es-query';
import type { Vis } from '../vis';
import type { VisTypePanelEditorContext } from '../vis_types/types';
import { getEmbeddable } from '../services';
import { initializeEditApi } from './initialize_edit_api';

jest.mock('..', () => ({
  urlFor: (id: string) => `#/edit/${id}`,
}));

jest.mock('../services', () => ({
  getCapabilities: jest.fn(() => ({})),
  getEmbeddable: jest.fn(),
}));

const navigateToEditor = jest.fn();
jest.mocked(getEmbeddable).mockReturnValue({
  getStateTransfer: () => ({ navigateToEditor }),
} as unknown as ReturnType<typeof getEmbeddable>);

const serializedVis = { title: 'legacy vis', type: 'my_vis', params: {}, data: {} };

const buildEditApi = ({
  openPanelEditor,
  savedObjectId,
  linkedToLibrary = Boolean(savedObjectId),
}: {
  linkedToLibrary?: boolean;
  openPanelEditor?: (context: VisTypePanelEditorContext) => Promise<boolean>;
  savedObjectId?: string;
}) => {
  const vis = {
    type: { openPanelEditor },
    serialize: () => serializedVis,
  } as unknown as Vis;
  const parentApi = {
    getAppContext: () => ({ currentAppId: 'dashboards', getCurrentPath: () => '/view/1' }),
  };
  const timeRange: TimeRange = { from: 'now-7d', to: 'now' };
  const reloadSavedObject = jest.fn(async () => {});
  const editApi = initializeEditApi({
    customTimeRange$: new BehaviorSubject<TimeRange | undefined>(timeRange),
    description$: new BehaviorSubject<string | undefined>('panel description'),
    linkedToLibrary,
    getPanelSettings: () => ({
      title: 'panel title',
      description: 'panel description',
      hide_title: true,
      time_range: timeRange,
    }),
    parentApi,
    reloadSavedObject,
    savedObjectId$: new BehaviorSubject<string | undefined>(savedObjectId),
    searchSessionId$: new BehaviorSubject<string | undefined>(undefined),
    title$: new BehaviorSubject<string | undefined>('panel title'),
    vis$: new BehaviorSubject<Vis>(vis),
    uuid: 'panel-1',
  });
  return { editApi, parentApi, reloadSavedObject, vis };
};

describe('initializeEditApi onEdit', () => {
  beforeEach(() => {
    navigateToEditor.mockClear();
  });

  test('opens the vis type editor with the context of a by-reference panel', async () => {
    const openPanelEditor = jest.fn(async () => true);
    const { editApi, parentApi, reloadSavedObject, vis } = buildEditApi({
      openPanelEditor,
      savedObjectId: 'vis-1',
    });

    await editApi.onEdit?.();

    expect(openPanelEditor).toHaveBeenCalledWith({
      vis,
      savedObjectId: 'vis-1',
      uuid: 'panel-1',
      parentApi,
      panelSettings: {
        title: 'panel title',
        description: 'panel description',
        hide_title: true,
        time_range: { from: 'now-7d', to: 'now' },
      },
      reloadSavedObject,
    });
  });

  test('opens the vis type editor without a saved object id for a by-value panel', async () => {
    const openPanelEditor = jest.fn(async (_context: VisTypePanelEditorContext) => true);
    const { editApi } = buildEditApi({ openPanelEditor });

    await editApi.onEdit?.();

    expect(openPanelEditor).toHaveBeenCalledWith(
      expect.objectContaining({ savedObjectId: undefined })
    );
  });

  test('opens the vis type editor without a saved object id for a by-value panel whose vis keeps an id', async () => {
    const openPanelEditor = jest.fn(async (_context: VisTypePanelEditorContext) => true);
    const { editApi } = buildEditApi({
      openPanelEditor,
      savedObjectId: 'vis-1',
      linkedToLibrary: false,
    });

    await editApi.onEdit?.();

    expect(openPanelEditor).toHaveBeenCalledWith(
      expect.objectContaining({ savedObjectId: undefined })
    );
  });

  test('does not navigate when the vis type editor handled Edit', async () => {
    const { editApi } = buildEditApi({
      openPanelEditor: async () => true,
      savedObjectId: 'vis-1',
    });

    await editApi.onEdit?.();

    expect(navigateToEditor).not.toHaveBeenCalled();
  });

  const expectNavigationToVisualize = (path: string) => {
    expect(navigateToEditor).toHaveBeenCalledWith('visualize', {
      path,
      state: {
        embeddableId: 'panel-1',
        valueInput: {
          savedVis: serializedVis,
          title: 'panel title',
          description: 'panel description',
          timeRange: { from: 'now-7d', to: 'now' },
        },
        originatingApp: 'dashboards',
        searchSessionId: undefined,
        originatingPath: '/view/1',
      },
    });
  };

  test('navigates to the Visualize app when the vis type editor declines', async () => {
    const { editApi } = buildEditApi({
      openPanelEditor: async () => false,
      savedObjectId: 'vis-1',
    });

    await editApi.onEdit?.();

    expectNavigationToVisualize('#/edit/vis-1');
  });

  test('navigates to the Visualize app when the vis type has no editor', async () => {
    const { editApi } = buildEditApi({});

    await editApi.onEdit?.();

    expectNavigationToVisualize('#/edit_by_value');
  });
});
