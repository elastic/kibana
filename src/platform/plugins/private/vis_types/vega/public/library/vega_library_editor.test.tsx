/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { coreMock } from '@kbn/core/public/mocks';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import type { TimeRange } from '@kbn/es-query';
import { Subject } from 'rxjs';
import type { StatefulSearchBarProps } from '@kbn/unified-search-plugin/public';
import { unifiedSearchPluginMock } from '@kbn/unified-search-plugin/public/mocks';
import { VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import type { VegaReadResponseBody } from '../../server/api/read/types';
import type { VegaEditableState } from '../lib/editable_state';
import { setData } from '../services';
import { updateLegacyVegaVisualization } from './legacy_vega_visualization_client';
import { saveVegaToLibrary } from './save_to_library';
import { createVegaLibraryClientMock } from './vega_library_client.mock';
import { VegaLibraryEditor } from './vega_library_editor';

jest.mock('../components/vega_vis_editor', () => ({
  VegaSpecEditor: ({
    editorValue,
    onChange,
  }: {
    editorValue: string;
    onChange: (value: string) => void;
  }) => (
    <div>
      <div data-test-subj="vegaSpecEditorValue">{editorValue}</div>
      <button onClick={() => onChange('{ mark: bar }')}>changeSpec</button>
      <button onClick={() => onChange(mockOverLimitSpec)}>lengthenSpec</button>
    </div>
  ),
}));

// Read when the mocked editor renders, after the hoisted mock factory has run.
const mockOverLimitSpec = `{ mark: "${'x'.repeat(VEGA_MAX_SPEC_LENGTH)}" }`;

const createFilters = (count: number) =>
  Array.from({ length: count }, () => ({ meta: {}, query: { match_all: {} } }));

const openSaveMenu = async () => {
  await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonMenu'));
  return screen.findByTestId('vegaLibraryEditorSaveAsNewButton');
};

const mockPreview = jest.fn();
jest.mock('@kbn/presentation-util-plugin/public', () => ({
  ...jest.requireActual('@kbn/presentation-util-plugin/public'),
  EmbeddableEditorPreview: (props: {
    serializedState: unknown;
    toolbar?: React.ReactNode;
    onClose?: () => void;
  }) => {
    mockPreview(props);
    return <div data-test-subj="mockPreview">{props.toolbar}</div>;
  },
}));

const mockTimePicker = jest.fn();
jest.mock('./preview_time_picker', () => ({
  PreviewTimePicker: (props: unknown): null => {
    mockTimePicker(props);
    return null;
  },
}));
const lastTimePickerProps = () => mockTimePicker.mock.lastCall?.[0];

jest.mock('../default_spec', () => ({ getDefaultSpec: () => '{ mark: default }' }));
jest.mock('./save_to_library', () => ({ saveVegaToLibrary: jest.fn() }));
jest.mock('./legacy_vega_visualization_client', () => ({
  updateLegacyVegaVisualization: jest.fn(),
}));
jest.mock('../lib/extract_index_pattern', () => ({
  extractIndexPatternsFromSpec: jest.fn().mockResolvedValue([]),
}));

type EditorItem = React.ComponentProps<typeof VegaLibraryEditor>['item'];

const item: { id: string; data: VegaReadResponseBody['data'] } = {
  id: 'item-1',
  data: {
    title: 'My chart',
    description: 'A chart',
    tags: ['tag-1'],
    spec: { format: 'hjson', value: '{ mark: point }' },
  },
};

const lastPreviewState = () => mockPreview.mock.lastCall?.[0].serializedState;

const renderEditor = ({
  canSave = true,
  canCreate = canSave,
  allowSaveAsNew,
  onPreview,
  editorItem = item,
  onCreate,
}: {
  canSave?: boolean;
  canCreate?: boolean;
  allowSaveAsNew?: boolean;
  onPreview?: (state: VegaEditableState) => void;
  editorItem?: EditorItem;
  onCreate?: (created: { id: string; data: VegaReadResponseBody['data'] }) => void;
} = {}) => {
  const core = coreMock.createStart();
  const client = createVegaLibraryClientMock();
  client.update.mockImplementation(async (id, data) => ({ id, data, meta: {} }));
  const closeFlyout = jest.fn();
  const { SearchBar } = unifiedSearchPluginMock.createStartContract().ui;
  const getSearchBarProps = (): StatefulSearchBarProps => {
    const props = jest.mocked(SearchBar).mock.lastCall?.[0];
    if (!props) throw new Error('SearchBar has not rendered');
    return props;
  };

  render(
    <VegaLibraryEditor
      core={core}
      client={client}
      SearchBar={SearchBar}
      item={editorItem}
      canSave={canSave}
      canCreate={canCreate}
      allowSaveAsNew={allowSaveAsNew}
      onPreview={onPreview}
      onCreate={onCreate}
      closeFlyout={closeFlyout}
      ariaLabelledBy="vegaLibraryEditorTitle"
    />
  );

  return { core, client, closeFlyout, getSearchBarProps };
};

describe('VegaLibraryEditor', () => {
  let timefilter: DataPublicPluginStart['query']['timefilter']['timefilter'];

  beforeEach(() => {
    jest.clearAllMocks();
    const data = dataPluginMock.createStartContract();
    jest
      .mocked(data.query.queryString.getDefaultQuery)
      .mockReturnValue({ language: 'lucene', query: '' });
    // Stands in for the global time range, which emits an update whenever it is set.
    ({ timefilter } = data.query.timefilter);
    let time: TimeRange = { from: 'now-15m', to: 'now' };
    const timeUpdate$ = new Subject<void>();
    jest.mocked(timefilter.getTime).mockImplementation(() => time);
    jest.mocked(timefilter.getTimeUpdate$).mockReturnValue(timeUpdate$);
    jest.mocked(timefilter.setTime).mockImplementation((next) => {
      time = next as TimeRange;
      timeUpdate$.next();
    });
    setData(data);
  });

  describe('an existing item', () => {
    it('opens with its spec and title', async () => {
      renderEditor();

      expect(
        await screen.findByRole('heading', { name: 'Edit Vega visualization: My chart' })
      ).toBeInTheDocument();
      expect(screen.getByTestId('vegaSpecEditorValue')).toHaveTextContent('{ mark: point }');
      expect(lastPreviewState()).toEqual({
        spec: { format: 'hjson', value: '{ mark: point }' },
      });
      expect(screen.getByTestId('vegaLibraryEditorCloseButton')).toHaveTextContent('Close');
    });

    it('cannot be saved until something changes', async () => {
      renderEditor();

      expect(await screen.findByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();

      await userEvent.click(screen.getByText('changeSpec'));

      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeEnabled();
    });

    it('saves the changes in place, keeps the title, description and tags, and stays open', async () => {
      const { client, core, closeFlyout } = renderEditor();

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary'));

      await waitFor(() =>
        expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith('Saved "My chart"')
      );
      expect(client.update).toHaveBeenCalledWith('item-1', {
        ...item.data,
        spec: { format: 'hjson', value: '{ mark: bar }' },
      });
      expect(saveVegaToLibrary).not.toHaveBeenCalled();
      expect(closeFlyout).not.toHaveBeenCalled();
      // The saved draft has no unsaved changes, so Close closes without asking.
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();
      await userEvent.click(screen.getByTestId('vegaLibraryEditorCloseButton'));
      expect(closeFlyout).toHaveBeenCalledTimes(1);
    });

    it('saves the query and filters with the item', async () => {
      const { client, getSearchBarProps } = renderEditor();
      await screen.findByText('changeSpec');

      await act(async () => {
        getSearchBarProps().onQuerySubmit?.({
          query: { query: 'status:active', language: 'kuery' },
          dateRange: { from: 'now-15m', to: 'now' },
        });
      });
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary'));

      await waitFor(() =>
        expect(client.update).toHaveBeenCalledWith(
          'item-1',
          expect.objectContaining({ query: { expression: 'status:active', language: 'kql' } })
        )
      );
    });

    it('shows the error and stays open when the update fails', async () => {
      const { client, core, closeFlyout } = renderEditor();
      const error = new Error('conflict');
      jest.mocked(client.update).mockRejectedValue(error);

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary'));

      await waitFor(() =>
        expect(core.notifications.toasts.addError).toHaveBeenCalledWith(error, {
          title: 'Unable to save Vega visualization',
        })
      );
      expect(closeFlyout).not.toHaveBeenCalled();
    });

    it('cannot be saved or saved as new with more than 100 filters, until some are removed', async () => {
      const { getSearchBarProps } = renderEditor();
      await userEvent.click(await screen.findByText('changeSpec'));

      await act(async () => {
        getSearchBarProps().onFiltersUpdated?.(createFilters(101));
      });

      expect(screen.getByTestId('vegaEditorTooManyFiltersCallout')).toHaveTextContent(
        'A Vega visualization can have at most 100 filters. Remove some to save.'
      );
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();
      const saveAsNewButton = await openSaveMenu();
      fireEvent.click(saveAsNewButton);
      expect(saveAsNewButton).toBeDisabled();
      expect(saveVegaToLibrary).not.toHaveBeenCalled();

      await act(async () => {
        getSearchBarProps().onFiltersUpdated?.(createFilters(100));
      });

      expect(screen.queryByTestId('vegaEditorTooManyFiltersCallout')).not.toBeInTheDocument();
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeEnabled();
      expect(screen.getByTestId('vegaLibraryEditorSaveAsNewButton')).toBeEnabled();
    });

    it('cannot be saved or saved as new with an HJSON spec over the length limit, until it is shortened', async () => {
      renderEditor();
      await userEvent.click(await screen.findByText('lengthenSpec'));

      expect(screen.getByTestId('vegaEditorSpecTooLongCallout')).toHaveTextContent(
        'A Vega visualization can have an HJSON spec of at most 1,000,000 characters. Shorten it to save.'
      );
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();
      const saveAsNewButton = await openSaveMenu();
      fireEvent.click(saveAsNewButton);
      expect(saveAsNewButton).toBeDisabled();
      expect(saveVegaToLibrary).not.toHaveBeenCalled();

      await userEvent.click(screen.getByText('changeSpec'));

      expect(screen.queryByTestId('vegaEditorSpecTooLongCallout')).not.toBeInTheDocument();
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeEnabled();
      expect(screen.getByTestId('vegaLibraryEditorSaveAsNewButton')).toBeEnabled();
    });

    it('saves a copy with the current draft and the details of the item, and edits the copy', async () => {
      const copy = {
        ...item.data,
        title: 'Copy',
        spec: { format: 'hjson' as const, value: '{ mark: bar }' },
      };
      jest.mocked(saveVegaToLibrary).mockResolvedValue({ id: 'copy', data: copy });
      const onCreate = jest.fn();
      const { client, core, closeFlyout } = renderEditor({ onCreate });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonMenu'));
      // The menu's popover ignores pointer events while it animates in.
      fireEvent.click(await screen.findByTestId('vegaLibraryEditorSaveAsNewButton'));

      expect(
        await screen.findByRole('heading', { name: 'Edit Vega visualization: Copy' })
      ).toBeInTheDocument();
      expect(saveVegaToLibrary).toHaveBeenCalledWith(
        expect.objectContaining({
          state: { spec: { format: 'hjson', value: '{ mark: bar }' } },
          initialDetails: { title: 'My chart', description: 'A chart', tags: ['tag-1'] },
        })
      );
      expect(client.update).not.toHaveBeenCalled();
      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith('Saved "Copy"');
      expect(onCreate).toHaveBeenCalledWith({ id: 'copy', data: copy });
      expect(closeFlyout).not.toHaveBeenCalled();
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();
    });

    it('can save a copy of an unchanged item', async () => {
      jest.mocked(saveVegaToLibrary).mockResolvedValue(undefined);
      renderEditor();

      await userEvent.click(await screen.findByTestId('vegaLibraryEditorSaveButtonMenu'));
      // The menu's popover ignores pointer events while it animates in.
      fireEvent.click(await screen.findByTestId('vegaLibraryEditorSaveAsNewButton'));

      await waitFor(() => expect(saveVegaToLibrary).toHaveBeenCalledTimes(1));
    });

    it('offers no copy when it is opened from a dashboard panel', async () => {
      renderEditor({ allowSaveAsNew: false });

      await userEvent.click(await screen.findByText('changeSpec'));

      expect(screen.getByTestId('vegaLibraryEditorSaveButton')).toBeEnabled();
      expect(screen.queryByTestId('vegaLibraryEditorSaveButtonMenu')).not.toBeInTheDocument();
    });
  });

  describe('a legacy Vega visualization', () => {
    // Save updates the legacy Vega visualization in place, like a library item.
    const legacyItem: EditorItem = {
      id: 'legacy-vis',
      isLegacy: true,
      data: {
        title: 'Traffic chart',
        description: 'Requests by country',
        spec: { format: 'hjson', value: '{ mark: point }' },
        query: { language: 'kql', expression: 'bytes > 10' },
      },
    };

    beforeEach(() => {
      jest
        .mocked(updateLegacyVegaVisualization)
        .mockImplementation(async (_http, _id, data) => data);
    });

    it('looks like a library item, without telling the user it is legacy', async () => {
      renderEditor({ editorItem: legacyItem });

      expect(
        await screen.findByRole('heading', { name: 'Edit Vega visualization: Traffic chart' })
      ).toBeInTheDocument();
      expect(screen.queryByText(/legacy/i)).not.toBeInTheDocument();
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();
    });

    it('opens over-limit content, and saves it once it is within the limits', async () => {
      const overLimitItem: EditorItem = {
        ...legacyItem,
        data: {
          ...legacyItem.data,
          spec: { format: 'hjson', value: mockOverLimitSpec },
          filters: Array.from({ length: 101 }, () => ({
            type: 'condition' as const,
            condition: { field: 'status', operator: 'is' as const, value: 200 },
          })),
        },
      };
      const { core, getSearchBarProps } = renderEditor({
        editorItem: overLimitItem,
        allowSaveAsNew: true,
      });

      expect(await screen.findByTestId('vegaSpecEditorValue')).toHaveTextContent(mockOverLimitSpec);
      expect(screen.getByTestId('vegaEditorSpecTooLongCallout')).toBeInTheDocument();
      expect(screen.getByTestId('vegaEditorTooManyFiltersCallout')).toBeInTheDocument();
      expect(await openSaveMenu()).toBeDisabled();

      // Shortening the spec alone isn't enough.
      await userEvent.click(screen.getByText('changeSpec'));
      expect(screen.queryByTestId('vegaEditorSpecTooLongCallout')).not.toBeInTheDocument();
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();
      expect(screen.getByTestId('vegaLibraryEditorSaveAsNewButton')).toBeDisabled();

      await act(async () => {
        getSearchBarProps().onFiltersUpdated?.([]);
      });
      expect(screen.getByTestId('vegaLibraryEditorSaveAsNewButton')).toBeEnabled();
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary'));

      await waitFor(() =>
        expect(updateLegacyVegaVisualization).toHaveBeenCalledWith(
          core.http,
          'legacy-vis',
          expect.objectContaining({ spec: { format: 'hjson', value: '{ mark: bar }' } })
        )
      );
    });

    it('saves the edits to the legacy Vega visualization', async () => {
      const { client, core } = renderEditor({ editorItem: legacyItem });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary'));

      await waitFor(() =>
        expect(updateLegacyVegaVisualization).toHaveBeenCalledWith(core.http, 'legacy-vis', {
          title: 'Traffic chart',
          description: 'Requests by country',
          spec: { format: 'hjson', value: '{ mark: bar }' },
          query: { language: 'kql', expression: 'bytes > 10' },
        })
      );
      expect(client.update).not.toHaveBeenCalled();
      expect(saveVegaToLibrary).not.toHaveBeenCalled();
      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith('Saved "Traffic chart"');
      // Saved: nothing left to save.
      await waitFor(() =>
        expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled()
      );
    });

    it('closes after saving from a panel', async () => {
      const { closeFlyout } = renderEditor({
        editorItem: legacyItem,
        onPreview: jest.fn(),
        allowSaveAsNew: false,
      });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButton'));

      await waitFor(() => expect(closeFlyout).toHaveBeenCalledTimes(1));
      expect(updateLegacyVegaVisualization).toHaveBeenCalledTimes(1);
    });

    it('reports a failed save and stays open', async () => {
      jest.mocked(updateLegacyVegaVisualization).mockRejectedValue(new Error('Forbidden'));
      const { core, closeFlyout } = renderEditor({ editorItem: legacyItem, onPreview: jest.fn() });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary'));

      await waitFor(() =>
        expect(core.notifications.toasts.addError).toHaveBeenCalledWith(
          new Error('Forbidden'),
          expect.objectContaining({ title: 'Unable to save Vega visualization' })
        )
      );
      expect(closeFlyout).not.toHaveBeenCalled();
    });

    it('Save as new creates a Vega library item with the legacy details, leaving the legacy Vega visualization unchanged', async () => {
      const created = {
        id: 'new-item',
        data: { ...legacyItem.data, spec: { format: 'hjson' as const, value: '{ mark: bar }' } },
      };
      jest.mocked(saveVegaToLibrary).mockResolvedValue(created);
      const onCreate = jest.fn();
      const { client, closeFlyout } = renderEditor({
        editorItem: legacyItem,
        onPreview: jest.fn(),
        onCreate,
      });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonMenu'));
      // The menu's popover ignores pointer events while it animates in.
      fireEvent.click(await screen.findByTestId('vegaLibraryEditorSaveAsNewButton'));

      await waitFor(() => expect(onCreate).toHaveBeenCalledWith(created));
      expect(saveVegaToLibrary).toHaveBeenCalledWith(
        expect.objectContaining({
          state: {
            spec: { format: 'hjson', value: '{ mark: bar }' },
            query: { language: 'kql', expression: 'bytes > 10' },
          },
          initialDetails: {
            title: 'Traffic chart',
            description: 'Requests by country',
            tags: undefined,
          },
        })
      );
      expect(updateLegacyVegaVisualization).not.toHaveBeenCalled();
      expect(client.update).not.toHaveBeenCalled();
      // The panel switches to the new item once the editor closes.
      expect(closeFlyout).toHaveBeenCalledTimes(1);
    });

    it('changes nothing when Save as new is cancelled', async () => {
      jest.mocked(saveVegaToLibrary).mockResolvedValue(undefined);
      const onCreate = jest.fn();
      const { client, closeFlyout } = renderEditor({
        editorItem: legacyItem,
        onPreview: jest.fn(),
        onCreate,
      });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonMenu'));
      // The menu's popover ignores pointer events while it animates in.
      fireEvent.click(await screen.findByTestId('vegaLibraryEditorSaveAsNewButton'));

      await waitFor(() => expect(saveVegaToLibrary).toHaveBeenCalledTimes(1));
      expect(onCreate).not.toHaveBeenCalled();
      expect(updateLegacyVegaVisualization).not.toHaveBeenCalled();
      expect(client.update).not.toHaveBeenCalled();
      expect(closeFlyout).not.toHaveBeenCalled();
      // The edits are still there to save.
      expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeEnabled();
    });

    it('Save as new in the library goes on to edit the new Vega library item, so Save updates it instead', async () => {
      const created = {
        id: 'new-item',
        data: { ...legacyItem.data, title: 'Traffic copy' },
      };
      jest.mocked(saveVegaToLibrary).mockResolvedValue(created);
      const { client, closeFlyout, getSearchBarProps } = renderEditor({ editorItem: legacyItem });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonMenu'));
      // The menu's popover ignores pointer events while it animates in.
      fireEvent.click(await screen.findByTestId('vegaLibraryEditorSaveAsNewButton'));

      expect(
        await screen.findByRole('heading', { name: 'Edit Vega visualization: Traffic copy' })
      ).toBeInTheDocument();
      expect(closeFlyout).not.toHaveBeenCalled();

      await act(async () => {
        getSearchBarProps().onQuerySubmit?.({
          query: { query: 'status:active', language: 'kuery' },
          dateRange: { from: 'now-15m', to: 'now' },
        });
      });
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary'));

      await waitFor(() =>
        expect(client.update).toHaveBeenCalledWith(
          'new-item',
          expect.objectContaining({ title: 'Traffic copy' })
        )
      );
      expect(updateLegacyVegaVisualization).not.toHaveBeenCalled();
    });

    it('is read only, like a library item, without permission to save or create library items', async () => {
      renderEditor({ editorItem: legacyItem, canSave: false });

      expect(await screen.findByTestId('vegaLibraryEditorReadOnlyBadge')).toBeInTheDocument();
      expect(screen.queryByTestId('vegaLibraryEditorSaveButton')).not.toBeInTheDocument();
      expect(screen.queryByText(/legacy/i)).not.toBeInTheDocument();
    });

    describe('with permission to create library items but not to save it', () => {
      it('disables Save and offers Save as new', async () => {
        jest.mocked(saveVegaToLibrary).mockResolvedValue({ id: 'new-item', data: legacyItem.data });
        const onCreate = jest.fn();
        renderEditor({
          editorItem: legacyItem,
          canSave: false,
          canCreate: true,
          onPreview: jest.fn(),
          onCreate,
        });

        await userEvent.click(await screen.findByText('changeSpec'));

        expect(screen.getByTestId('vegaLibraryEditorSaveButtonPrimary')).toBeDisabled();
        expect(screen.queryByTestId('vegaLibraryEditorReadOnlyBadge')).not.toBeInTheDocument();
        await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButtonMenu'));
        // The menu's popover ignores pointer events while it animates in.
        fireEvent.click(await screen.findByTestId('vegaLibraryEditorSaveAsNewButton'));

        await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
        expect(updateLegacyVegaVisualization).not.toHaveBeenCalled();
      });

      it('asks before discarding changes, since they can still be saved as new', async () => {
        const { closeFlyout } = renderEditor({
          editorItem: legacyItem,
          canSave: false,
          canCreate: true,
        });

        await userEvent.click(await screen.findByText('changeSpec'));
        await userEvent.click(screen.getByTestId('vegaLibraryEditorCloseButton'));

        expect(await screen.findByTestId('vegaLibraryEditorDiscardModal')).toBeInTheDocument();
        expect(closeFlyout).not.toHaveBeenCalled();
      });
    });

    it('does not offer Save as new without permission to create library items', async () => {
      renderEditor({ editorItem: legacyItem, canSave: true, canCreate: false });

      await userEvent.click(await screen.findByText('changeSpec'));

      expect(screen.getByTestId('vegaLibraryEditorSaveButton')).toBeEnabled();
      expect(screen.queryByTestId('vegaLibraryEditorSaveButtonMenu')).not.toBeInTheDocument();
    });
  });

  describe('preview', () => {
    it('only changes when running the preview', async () => {
      renderEditor();
      await userEvent.click(await screen.findByText('changeSpec'));

      expect(lastPreviewState().spec.value).toBe('{ mark: point }');
      expect(screen.getByTestId('vegaLibraryEditorPreviewButton')).toBeEnabled();

      await userEvent.click(screen.getByTestId('vegaLibraryEditorPreviewButton'));

      expect(lastPreviewState().spec.value).toBe('{ mark: bar }');
      expect(screen.getByTestId('vegaLibraryEditorPreviewButton')).toBeDisabled();
    });

    it('follows query and filter changes right away', async () => {
      const { getSearchBarProps } = renderEditor();
      await screen.findByText('changeSpec');

      await act(async () => {
        getSearchBarProps().onQuerySubmit?.({
          query: { query: 'status:active', language: 'kuery' },
          dateRange: { from: 'now-15m', to: 'now' },
        });
      });

      expect(lastPreviewState()).toEqual({
        spec: { format: 'hjson', value: '{ mark: point }' },
        query: { expression: 'status:active', language: 'kql' },
      });
      // Only spec changes need Run preview.
      expect(screen.getByTestId('vegaLibraryEditorPreviewButton')).toBeDisabled();
    });

    it('keeps the previewed spec while applying query changes', async () => {
      const { getSearchBarProps } = renderEditor();
      await userEvent.click(await screen.findByText('changeSpec'));

      await act(async () => {
        getSearchBarProps().onQuerySubmit?.({
          query: { query: 'status:active', language: 'kuery' },
          dateRange: { from: 'now-15m', to: 'now' },
        });
      });

      expect(lastPreviewState().spec.value).toBe('{ mark: point }');
      expect(lastPreviewState().query).toEqual({ expression: 'status:active', language: 'kql' });
      expect(screen.getByTestId('vegaLibraryEditorPreviewButton')).toBeEnabled();
    });

    it('sets the global time range from the preview time picker', async () => {
      renderEditor();
      await screen.findByTestId('mockPreview');

      await act(async () => {
        lastTimePickerProps().onTimeRangeChange({ from: 'now-7d', to: 'now' });
      });

      expect(timefilter.setTime).toHaveBeenCalledWith({ from: 'now-7d', to: 'now' });
      expect(lastTimePickerProps().timeRange).toEqual({ from: 'now-7d', to: 'now' });
      expect(mockPreview.mock.lastCall?.[0].getParentApi().timeRange$.getValue()).toEqual({
        from: 'now-7d',
        to: 'now',
      });
    });

    // A spec's `kibanaSetTimeFilter`, such as a brush, sets the global time range.
    it('follows changes to the global time range', async () => {
      renderEditor();
      await screen.findByTestId('mockPreview');

      await act(async () => {
        timefilter.setTime({ from: 'now-1h', to: 'now' });
      });

      expect(lastTimePickerProps().timeRange).toEqual({ from: 'now-1h', to: 'now' });
      expect(mockPreview.mock.lastCall?.[0].getParentApi().timeRange$.getValue()).toEqual({
        from: 'now-1h',
        to: 'now',
      });
    });

    it('reopens with the run preview button after it is closed', async () => {
      renderEditor();
      await screen.findByTestId('mockPreview');

      await act(async () => {
        mockPreview.mock.lastCall?.[0].onClose();
      });

      expect(screen.queryByTestId('mockPreview')).not.toBeInTheDocument();
      expect(screen.getByTestId('vegaLibraryEditorPreviewButton')).toBeEnabled();

      await userEvent.click(screen.getByTestId('vegaLibraryEditorPreviewButton'));

      expect(screen.getByTestId('mockPreview')).toBeInTheDocument();
      expect(screen.getByTestId('vegaLibraryEditorPreviewButton')).toBeDisabled();
    });

    it('is disabled until the draft differs from the previewed one', async () => {
      renderEditor();

      expect(await screen.findByTestId('vegaLibraryEditorPreviewButton')).toBeDisabled();
    });
  });

  describe('in a panel', () => {
    it('previews in the panel instead of a preview flyout', async () => {
      const onPreview = jest.fn();
      renderEditor({ onPreview });

      await userEvent.click(await screen.findByText('changeSpec'));
      expect(screen.queryByTestId('mockPreview')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('vegaLibraryEditorPreviewButton'));

      expect(onPreview).toHaveBeenLastCalledWith({
        spec: { format: 'hjson', value: '{ mark: bar }' },
      });
      expect(screen.queryByTestId('mockPreview')).not.toBeInTheDocument();
    });

    // The panel reloads the item once the editor closes.
    it('closes after saving', async () => {
      const { client, closeFlyout } = renderEditor({ onPreview: jest.fn(), allowSaveAsNew: false });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorSaveButton'));

      await waitFor(() => expect(closeFlyout).toHaveBeenCalledTimes(1));
      expect(client.update).toHaveBeenCalledTimes(1);
    });

    it('follows query changes right away, keeping the previewed spec', async () => {
      const onPreview = jest.fn();
      const { getSearchBarProps } = renderEditor({ onPreview });
      await userEvent.click(await screen.findByText('changeSpec'));

      await act(async () => {
        getSearchBarProps().onQuerySubmit?.({
          query: { language: 'kuery', query: 'bytes > 10' },
          dateRange: { from: 'now-15m', to: 'now' },
        });
      });

      expect(onPreview).toHaveBeenLastCalledWith({
        spec: { format: 'hjson', value: '{ mark: point }' },
        query: { language: 'kql', expression: 'bytes > 10' },
      });
    });
  });

  describe('closing', () => {
    it('closes right away when nothing changed', async () => {
      const { closeFlyout } = renderEditor();

      await userEvent.click(await screen.findByTestId('vegaLibraryEditorCloseButton'));

      expect(closeFlyout).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('vegaLibraryEditorDiscardModal')).not.toBeInTheDocument();
    });

    it('asks before discarding changes, and keeps editing on request', async () => {
      const { closeFlyout } = renderEditor();

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorCloseButton'));

      expect(await screen.findByTestId('vegaLibraryEditorDiscardModal')).toBeInTheDocument();
      fireEvent.click(screen.getByText('Keep editing'));

      await waitFor(() =>
        expect(screen.queryByTestId('vegaLibraryEditorDiscardModal')).not.toBeInTheDocument()
      );
      expect(closeFlyout).not.toHaveBeenCalled();
    });

    it('closes after confirming to discard changes', async () => {
      const { closeFlyout } = renderEditor();

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorCloseButton'));
      fireEvent.click(await screen.findByText('Discard changes'));

      await waitFor(() => expect(closeFlyout).toHaveBeenCalledTimes(1));
    });
  });

  describe('without permission to save', () => {
    it('shows a read only badge and no save action', async () => {
      renderEditor({ canSave: false });

      expect(await screen.findByTestId('vegaLibraryEditorReadOnlyBadge')).toBeInTheDocument();
      expect(screen.queryByTestId('vegaLibraryEditorSaveButton')).not.toBeInTheDocument();
      expect(screen.queryByTestId('vegaLibraryEditorSaveButtonPrimary')).not.toBeInTheDocument();
      expect(screen.getByTestId('vegaLibraryEditorCloseButton')).toHaveTextContent('Close');
    });

    it('can still be edited and previewed', async () => {
      renderEditor({ canSave: false });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorPreviewButton'));

      expect(lastPreviewState().spec.value).toBe('{ mark: bar }');
    });

    it('closes without asking, since nothing can be saved', async () => {
      const { closeFlyout } = renderEditor({ canSave: false });

      await userEvent.click(await screen.findByText('changeSpec'));
      await userEvent.click(screen.getByTestId('vegaLibraryEditorCloseButton'));

      expect(closeFlyout).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('vegaLibraryEditorDiscardModal')).not.toBeInTheDocument();
    });

    it('does not show the read only badge to users who can save', async () => {
      renderEditor();

      await screen.findByTestId('vegaLibraryEditorSaveButton');
      expect(screen.queryByTestId('vegaLibraryEditorReadOnlyBadge')).not.toBeInTheDocument();
    });
  });
});
