/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { of } from 'rxjs';
import { CONTENT_LIST_TEST_SUBJECTS } from '@kbn/content-list-common';
import { contentListQueryClient } from '@kbn/content-list-provider';
import { coreMock } from '@kbn/core/public/mocks';
import { embeddablePluginMock } from '@kbn/embeddable-plugin/public/mocks';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import type { SavedObjectsTaggingApi } from '@kbn/saved-objects-tagging-oss-plugin/public';
import { taggingApiMock } from '@kbn/saved-objects-tagging-oss-plugin/public/mocks';
import type { VisualizationsStart } from '@kbn/visualizations-plugin/public';
import { visualizationsPluginMock } from '@kbn/visualizations-plugin/public/mocks';
import { VisualizationContentList } from './visualization_content_list';

type Visualization = Awaited<ReturnType<VisualizationsStart['findListItems']>>['hits'][number];

const lens = {
  id: 'lens-1',
  title: 'Requests over time',
  description: 'Hourly request counts',
  savedObjectType: 'lens',
  typeTitle: 'Lens',
  references: [],
  editor: { editApp: 'lens', editUrl: '/edit/lens-1?view=chart' },
} satisfies Visualization;

const pie = {
  id: 'pie-1',
  title: 'Requests by region',
  savedObjectType: 'visualization',
  typeTitle: 'Pie',
  references: [],
  editor: { editUrl: '/edit/pie-1' },
} satisfies Visualization;

const breadcrumbs = [
  { text: 'Dashboards', href: '/app/dashboards#/list' },
  { text: 'Visualizations', href: '/app/dashboards#/list/visualizations' },
];

const setup = (
  hits: Visualization[] = [lens],
  {
    listingLimit = 1000,
    savedObjectsTagging,
  }: {
    listingLimit?: number;
    savedObjectsTagging?: SavedObjectsTaggingApi;
  } = {}
) => {
  const user = userEvent.setup();
  const core = coreMock.createStart();
  core.application.capabilities = {
    ...core.application.capabilities,
    visualize_v2: { save: true, delete: true },
  };
  core.application.currentAppId$ = of('dashboards');
  core.uiSettings.get.mockImplementation((key) =>
    key === 'savedObjects:listingLimit' ? listingLimit : 20
  );

  const embeddable = embeddablePluginMock.createStartContract();
  const stateTransfer = embeddable.getStateTransfer();
  embeddable.getStateTransfer.mockReturnValue(stateTransfer);

  const visualizations = visualizationsPluginMock.createStartContract();
  const findItems = jest.mocked(visualizations.findListItems);
  findItems.mockResolvedValue({ hits, total: hits.length });
  const deleteItem = jest.mocked(visualizations.deleteVisualizationLibraryItem);
  const updateItem = jest.mocked(visualizations.updateVisualizationLibraryItem);

  renderWithKibanaRenderContext(
    <VisualizationContentList
      core={core}
      embeddable={embeddable}
      getBreadcrumbs={() => breadcrumbs}
      savedObjectsTagging={savedObjectsTagging}
      visualizations={visualizations}
    />
  );

  const openDetails = async () => {
    await user.click(await screen.findByTestId(CONTENT_LIST_TEST_SUBJECTS.actionInspect));
    const [[flyout]] = core.overlays.openSystemFlyout.mock.calls;
    renderWithKibanaRenderContext(flyout);
  };

  return {
    addError: core.notifications.toasts.addError,
    deleteItem,
    findItems,
    navigateToEditor: stateTransfer.navigateToEditor,
    openDetails,
    updateItem,
    user,
  };
};

// Failing: See https://github.com/elastic/kibana/issues/313342
describe.skip('VisualizationContentList', () => {
  afterEach(() => {
    contentListQueryClient.clear();
  });

  it('filters by included and excluded tag IDs, caps the fetch, and displays the returned metadata', async () => {
    const savedObjectsTagging = taggingApiMock.create();
    savedObjectsTagging.ui.getTagList.mockReturnValue([
      { id: 'tag-prod', name: 'Production', description: '', color: '#000000', managed: false },
      { id: 'tag-old', name: 'Archived', description: '', color: '#000000', managed: false },
    ]);
    const taggedLens = {
      ...lens,
      references: [{ id: 'tag-prod', type: 'tag', name: 'tag-tag-prod' }],
    };
    const { user, findItems } = setup([taggedLens], { listingLimit: 12_000, savedObjectsTagging });

    const search = await screen.findByRole('searchbox');
    await user.click(search);
    await user.paste('Requests tag:Production -tag:Archived');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(findItems).toHaveBeenLastCalledWith(
        'Requests',
        10_000,
        [{ id: 'tag-prod', type: 'tag' }],
        [{ id: 'tag-old', type: 'tag' }]
      )
    );
    expect(await screen.findByRole('button', { name: lens.title })).toBeVisible();
    expect(screen.getByText(lens.description)).toBeVisible();
    expect(screen.getByText('Lens')).toBeVisible();
  });

  it.each([
    { kind: 'managed', overrides: { managed: true }, reason: /Elastic manages this visualization/ },
    { kind: 'read-only', overrides: { readOnly: true }, reason: /no longer supported/ },
    {
      kind: 'errored',
      overrides: { error: 'Visualization failed' },
      reason: /no longer supported/,
    },
    { kind: 'editor-less', overrides: { editor: undefined }, reason: /no longer supported/ },
  ])('shows the details restriction for $kind visualizations', async ({ overrides, reason }) => {
    const { openDetails } = setup([{ ...lens, ...overrides }]);

    await openDetails();

    expect(await screen.findByText(reason)).toBeVisible();
    expect(screen.getByTestId('nameInput')).toHaveAttribute('readonly');
  });

  it('refreshes the listing after an in-place editor closes', async () => {
    const editor = Promise.withResolvers<void>();
    const onEdit = jest.fn(() => editor.promise);
    const { user, findItems } = setup([{ ...lens, editor: { onEdit } }]);

    await user.click(await screen.findByRole('button', { name: lens.title }));
    expect(onEdit).toHaveBeenCalledWith(lens.id);
    expect(findItems).toHaveBeenCalledTimes(1);

    const updated = { ...lens, title: 'Updated visualization' };
    findItems.mockResolvedValue({ hits: [updated], total: 1 });
    await act(async () => editor.resolve());

    expect(await screen.findByRole('button', { name: updated.title })).toBeVisible();
  });

  it.each([
    { item: lens, app: 'lens', path: '/edit/lens-1?view=chart&originatingApp=dashboards' },
    { item: pie, app: 'visualize', path: '#/edit/pie-1?originatingApp=dashboards' },
  ])('opens the $app editor with its Dashboards return path', async ({ item, app, path }) => {
    const { user, navigateToEditor } = setup([item]);

    await user.click(await screen.findByRole('button', { name: item.title }));

    await waitFor(() =>
      expect(navigateToEditor).toHaveBeenCalledWith(app, {
        path,
        state: { originatingApp: 'dashboards', breadcrumbs },
      })
    );
  });

  it('excludes managed rows from selection and deletes only unmanaged visualizations', async () => {
    const managedLens = { ...lens, id: 'managed-lens', title: 'Managed Lens chart', managed: true };
    const unsupported = {
      ...pie,
      id: 'unsupported-vis',
      title: 'Unsupported visualization',
      editor: undefined,
      error: 'Unknown visualization type',
      readOnly: true,
    };
    const { user, deleteItem, findItems } = setup([managedLens, pie, unsupported]);

    const managedRow = await screen.findByRole('row', { name: /Managed Lens chart/ });
    const checkbox = within(managedRow).getByRole('checkbox');
    expect(checkbox).toBeDisabled();
    expect(checkbox).toHaveAccessibleName(/Elastic manages this visualization/);

    await user.click(screen.getByRole('checkbox', { name: /select all rows/i }));
    await user.click(await screen.findByRole('button', { name: 'Delete 2 visualizations' }));
    findItems.mockResolvedValue({ hits: [managedLens], total: 1 });
    await user.click(await screen.findByTestId('confirmModalConfirmButton'));

    expect(deleteItem).toHaveBeenCalledTimes(2);
    expect(deleteItem).toHaveBeenCalledWith(pie.id, pie.savedObjectType);
    expect(deleteItem).toHaveBeenCalledWith(unsupported.id, unsupported.savedObjectType);
    await waitFor(() => expect(screen.queryByText(pie.title)).not.toBeInTheDocument());
    expect(screen.getByText(managedLens.title)).toBeVisible();
  });

  it('waits for bulk deletion to finish, reports a partial failure, and refreshes the list', async () => {
    const pendingDeletion = Promise.withResolvers<void>();
    const failure = new Error('Lens could not be deleted');
    const { user, deleteItem, addError, findItems } = setup([lens, pie]);
    deleteItem.mockImplementation((id) =>
      id === lens.id ? Promise.reject(failure) : pendingDeletion.promise
    );

    await user.click(await screen.findByRole('checkbox', { name: /select all rows/i }));
    await user.click(await screen.findByRole('button', { name: 'Delete 2 visualizations' }));
    await user.click(await screen.findByTestId('confirmModalConfirmButton'));

    expect(deleteItem).toHaveBeenCalledWith(lens.id, 'lens');
    expect(deleteItem).toHaveBeenCalledWith(pie.id, 'visualization');
    expect(addError).not.toHaveBeenCalled();
    expect(findItems).toHaveBeenCalledTimes(1);

    findItems.mockResolvedValue({ hits: [lens], total: 1 });
    await act(async () => pendingDeletion.resolve());

    expect(addError).toHaveBeenCalledWith(failure, { title: 'Error deleting visualization' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: pie.title })).not.toBeInTheDocument()
    );
    expect(screen.getByRole('button', { name: lens.title })).toBeVisible();
  });

  it('saves edited details through the saved object type of the selected row', async () => {
    const { user, openDetails, updateItem } = setup();
    await openDetails();

    const name = await screen.findByTestId('nameInput');
    await user.clear(name);
    await user.type(name, 'Renamed chart');
    const description = screen.getByTestId('descriptionInput');
    await user.clear(description);
    await user.type(description, 'New description');
    const save = screen.getByTestId('saveButton');
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);

    await waitFor(() =>
      expect(updateItem).toHaveBeenCalledWith(lens.id, 'lens', {
        title: 'Renamed chart',
        description: 'New description',
      })
    );
  });

  it.each([
    { action: 'Adds a tag', selectedTags: ['tag-prod', 'tag-archived'] },
    { action: 'Clears the last tag', selectedTags: [] },
  ])('$action from the details flyout', async ({ selectedTags }) => {
    const savedObjectsTagging = taggingApiMock.create();
    savedObjectsTagging.ui.getTagList.mockReturnValue([]);
    savedObjectsTagging.ui.components.SavedObjectSaveModalTagSelector.mockImplementation(
      ({ initialSelection, onTagsSelected }) => (
        <button type="button" onClick={() => onTagsSelected(selectedTags)}>
          {`Change tags (selected: ${initialSelection.join(', ')})`}
        </button>
      )
    );
    const taggedLens = {
      ...lens,
      references: [{ id: 'tag-prod', type: 'tag', name: 'tag-tag-prod' }],
    };
    const { user, openDetails, updateItem } = setup([taggedLens], { savedObjectsTagging });

    await openDetails();
    await user.click(screen.getByRole('button', { name: 'Change tags (selected: tag-prod)' }));
    const save = screen.getByTestId('saveButton');
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);

    await waitFor(() =>
      expect(updateItem).toHaveBeenCalledWith(lens.id, 'lens', {
        title: lens.title,
        description: lens.description,
        tags: selectedTags,
      })
    );
  });
});
