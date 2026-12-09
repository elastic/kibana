/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { CoreStart } from '@kbn/core/public';
import { openLazyFlyout, openLazySystemFlyout } from '@kbn/presentation-util';
import { getDefaultDataView } from '../lib/get_default_data_view';
import type { VegaEditableState } from '../lib/editable_state';
import type { VegaPluginStartDependencies } from '../plugin';
import { vegaTitleInWizard } from '../vega_icon';
import { getLegacyVegaVisualization } from './legacy_vega_visualization_client';
import { createVegaLibraryClient, type VegaLibraryItem } from './vega_library_client';

/** What the editor opens: a Vega library item, or a legacy Vega visualization's content. */
type VegaLibraryEditorTarget =
  | { id: string; legacyId?: never }
  | {
      id?: never;
      /** Opens a legacy Vega visualization, which Save updates in place. */
      legacyId: string;
    };

/**
 * Opens the editor for a Vega library item or a legacy Vega visualization. Resolves when the
 * editor closes, with the library item that Save as new created, if any.
 */
export const openVegaLibraryEditor = async ({
  core,
  deps,
  panel,
  ...target
}: {
  core: CoreStart;
  deps: Pick<VegaPluginStartDependencies, 'dataViews' | 'unifiedSearch' | 'savedObjectsTaggingOss'>;
  /** The dashboard or Canvas panel being edited, which shows the preview instead of a flyout. */
  panel?: { parentApi: unknown; uuid: string; onPreview: (state: VegaEditableState) => void };
} & VegaLibraryEditorTarget): Promise<VegaLibraryItem | undefined> => {
  const client = createVegaLibraryClient(core.http);
  const isLegacy = target.legacyId !== undefined;
  const canSaveVisualizations = Boolean(core.application.capabilities.visualize_v2?.save);
  let created: VegaLibraryItem | undefined;

  const loadItem = async () => {
    if (target.legacyId !== undefined) {
      const { legacyId } = target;
      const data = await getLegacyVegaVisualization(core.http, legacyId);
      return { id: legacyId, isLegacy: true, data };
    }
    const { id } = target;
    const { data } = await client.get(id);
    return { id, data };
  };

  const loadContent = async ({
    closeFlyout,
    ariaLabelledBy,
  }: {
    closeFlyout: () => void;
    ariaLabelledBy: string;
  }) => {
    const [item, defaultDataView, { VegaLibraryEditor }] = await Promise.all([
      loadItem(),
      getDefaultDataView(deps.dataViews),
      import('./vega_library_editor'),
    ]);

    return (
      <VegaLibraryEditor
        core={core}
        client={client}
        SearchBar={deps.unifiedSearch.ui.SearchBar}
        savedObjectsTagging={deps.savedObjectsTaggingOss?.getTaggingApi()}
        item={item}
        defaultDataView={defaultDataView}
        // The Visualize feature grants writing `visualization` and `vega` objects together.
        canSave={canSaveVisualizations}
        canCreate={canSaveVisualizations}
        allowSaveAsNew={
          // A legacy-referencing panel switches to the library item that Save as new creates. A
          // by-reference panel couldn't switch to a new copy of its library item, and the Visualize
          // library doesn't offer Save as new for a legacy Vega visualization yet.
          panel ? isLegacy : !isLegacy
        }
        onPreview={panel?.onPreview}
        onCreate={(createdItem) => {
          created = createdItem;
        }}
        closeFlyout={closeFlyout}
        ariaLabelledBy={ariaLabelledBy}
      />
    );
  };

  const sharedFlyoutProps = {
    // A stray click would otherwise discard unsaved edits.
    outsideClickCloses: false,
    // The flyout's close button would skip the editor's unsaved changes check, so the footer's Close button closes it.
    hideCloseButton: true,
    'data-test-subj': 'vegaLibraryEditorFlyout',
  } as const;

  const flyoutRef = panel
    ? openLazyFlyout({
        core,
        parentApi: panel.parentApi,
        loadContent,
        flyoutProps: {
          ...sharedFlyoutProps,
          // Placed like the by-value editor, next to the panel it previews in.
          focusedPanelId: panel.uuid,
          size: 'm',
        },
      })
    : // A system flyout, so the preview can open beside the editor as a child flyout.
      openLazySystemFlyout({
        core,
        loadContent,
        flyoutProps: {
          ...sharedFlyoutProps,
          // No `size`: the default width pairs with the size `m` preview flyout, while EUI doesn't
          // allow a parent and child flyout to both be `m`.
          title: vegaTitleInWizard,
          flyoutMenuProps: { hideCloseButton: true },
          // The library page has no panel to push aside, so cover it like a dialog would.
          type: 'overlay',
          ownFocus: true,
        },
      });

  await flyoutRef.onClose;
  return created;
};
