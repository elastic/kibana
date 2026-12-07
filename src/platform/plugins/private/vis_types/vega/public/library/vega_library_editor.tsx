/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { DataView } from '@kbn/data-views-plugin/public';
import type { TimeRange } from '@kbn/es-query';
import type { DefaultEmbeddableApi } from '@kbn/embeddable-plugin/public';
import type {
  HasSerializableState,
  HasSerializedChildState,
  PublishesTimeRange,
} from '@kbn/presentation-publishing';
import { EmbeddableEditorPreview, ManagedEditorFooter } from '@kbn/presentation-util-plugin/public';
import type { SavedObjectsTaggingApi } from '@kbn/saved-objects-tagging-oss-plugin/public';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { BehaviorSubject } from 'rxjs';
import { VEGA_EMBEDDABLE_TYPE } from '@kbn/vega-constants';
import type { VegaByValueState } from '../../server';
import type { VegaReadResponseBody } from '../../server/api/read/types';
import {
  VegaEditorBody,
  hasTooManyFilters,
  vegaEditorFlyoutBodyCss,
} from '../components/vega_editor_body';
import { parseSpec } from '../lib/parse_spec';
import { extractIndexPatternsFromSpec } from '../lib/extract_index_pattern';
import { fromDraft, isSameDraft, toDraft } from '../lib/editable_state';
import type { VegaDraft, VegaEditableState } from '../lib/editable_state';
import type { VegaPluginStartDependencies } from '../plugin';
import { getData } from '../services';
import { PreviewTimePicker } from './preview_time_picker';
import { saveVegaToLibrary } from './save_to_library';
import type { VegaLibraryClient } from './vega_library_client';

type VegaPreviewApi = DefaultEmbeddableApi<VegaByValueState> &
  HasSerializableState<VegaByValueState>;
type VegaPreviewParentApi = HasSerializedChildState<VegaByValueState> & PublishesTimeRange;

const saveLabel = i18n.translate('visTypeVega.libraryEditor.saveButtonLabel', {
  defaultMessage: 'Save',
});

const closeLabel = i18n.translate('visTypeVega.libraryEditor.closeButtonLabel', {
  defaultMessage: 'Close',
});

const savedMessage = (title: string) =>
  i18n.translate('visTypeVega.libraryEditor.savedToast', {
    defaultMessage: 'Saved "{title}"',
    values: { title },
  });

const legacyCalloutTitle = i18n.translate('visTypeVega.libraryEditor.legacyCalloutTitle', {
  defaultMessage:
    "Saving creates a new Vega visualization in the library. The original visualization isn't changed, and other dashboards that use it won't show your edits.",
});

interface LibraryItem {
  id: string;
  data: VegaReadResponseBody['data'];
}

interface VegaLibraryEditorProps {
  core: Pick<CoreStart, 'application' | 'http' | 'notifications' | 'uiSettings'>;
  client: VegaLibraryClient;
  SearchBar: VegaPluginStartDependencies['unifiedSearch']['ui']['SearchBar'];
  savedObjectsTagging?: SavedObjectsTaggingApi;
  /**
   * The library item to edit. Without an id, it's a legacy Vega visualization's content, which
   * isn't in the library: Save creates a new library item from it.
   */
  item: { id?: string; data: VegaReadResponseBody['data'] };
  /** Called with the library item that Save created from legacy content. */
  onCreate?: (created: LibraryItem) => void;
  defaultDataView?: DataView;
  /** Whether the user may save library items. Without it, the editor can still be used to explore. */
  canSave: boolean;
  /** Whether "Save as new" is offered. Dashboard panels can't switch to the new item. */
  allowSaveAsNew?: boolean;
  /** Shows the preview in the panel being edited, instead of in a flyout. */
  onPreview?: (state: VegaEditableState) => void;
  closeFlyout: () => void;
  ariaLabelledBy: string;
}

const getSpecDataViews = async (specText: string): Promise<DataView[]> => {
  // The editor text is HJSON or JSON, which HJSON also parses.
  const spec = parseSpec({ format: 'hjson', value: specText });
  // A spec that doesn't parse names no data views.
  if (!spec) return [];
  try {
    return await extractIndexPatternsFromSpec(spec);
  } catch {
    return [];
  }
};

export const VegaLibraryEditor = ({
  core,
  client,
  SearchBar,
  savedObjectsTagging,
  item,
  defaultDataView,
  canSave,
  allowSaveAsNew = true,
  onCreate,
  onPreview,
  closeFlyout,
  ariaLabelledBy,
}: VegaLibraryEditorProps) => {
  const initialDraft = useMemo<VegaDraft>(() => toDraft(item.data), [item]);
  const [draft, setDraft] = useState(initialDraft);
  // The item and draft as last saved. Save as new switches the editor to the copy.
  const [savedItem, setSavedItem] = useState(item);
  const [savedDraft, setSavedDraft] = useState(initialDraft);
  // Only the spec waits for Run preview; the preview follows query and filter changes right away.
  const [previewedSpec, setPreviewedSpec] = useState<Pick<VegaDraft, 'spec' | 'format'>>({
    spec: initialDraft.spec,
    format: initialDraft.format,
  });
  // The preview can only be closed while it is stacked over the editor on narrow screens.
  const [isPreviewOpen, setIsPreviewOpen] = useState(!onPreview);
  const [specDataViews, setSpecDataViews] = useState<DataView[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isDiscardConfirmOpen, setIsDiscardConfirmOpen] = useState(false);

  const isDirty = !isSameDraft(draft, savedDraft);
  // Legacy content isn't in the library until it's saved, so it can be saved unchanged.
  const isLegacy = savedItem.id === undefined;
  const canPreview = draft.spec !== previewedSpec.spec;

  // The data views follow the previewed spec, so they don't resolve on every keystroke.
  useEffect(() => {
    let isCurrent = true;
    getSpecDataViews(previewedSpec.spec).then((resolved) => {
      if (isCurrent) setSpecDataViews(resolved);
    });
    return () => {
      isCurrent = false;
    };
  }, [previewedSpec.spec]);

  // The library has no dashboard to take a time range from, so the preview follows the global
  // time range, which the date picker and a spec's `kibanaSetTimeFilter` both set.
  const { timefilter } = getData().query.timefilter;
  const timeRange$ = useMemo(
    () => new BehaviorSubject<TimeRange>(timefilter.getTime()),
    [timefilter]
  );
  const [timeRange, setTimeRange] = useState(timeRange$.getValue());
  useEffect(() => {
    const subscription = timefilter.getTimeUpdate$().subscribe(() => {
      const next = timefilter.getTime();
      setTimeRange(next);
      timeRange$.next(next);
    });
    return () => subscription.unsubscribe();
  }, [timefilter, timeRange$]);
  const getPreviewParentApi = useCallback(() => ({ timeRange$ }), [timeRange$]);

  const previewState = useMemo(
    () => fromDraft({ ...previewedSpec, query: draft.query, filters: draft.filters }),
    [previewedSpec, draft.query, draft.filters]
  );

  const reportSaveError = (error: Error) =>
    core.notifications.toasts.addError(error, {
      title: i18n.translate('visTypeVega.libraryEditor.saveErrorTitle', {
        defaultMessage: 'Unable to save Vega visualization',
      }),
    });

  // A panel reloads the item once the editor closes. The library keeps the editor open.
  const onSaved = (saved: LibraryItem, savedFrom: VegaDraft) => {
    core.notifications.toasts.addSuccess(savedMessage(saved.data.title));
    if (onPreview) {
      closeFlyout();
      return;
    }
    setSavedItem(saved);
    setSavedDraft(savedFrom);
  };

  const saveAsNewItem = async () => {
    const savedFrom = draft;
    setIsSaving(true);
    try {
      const created = await saveVegaToLibrary({
        client,
        state: fromDraft(savedFrom),
        initialDetails: {
          title: savedItem.data.title,
          description: savedItem.data.description,
          tags: savedItem.data.tags,
        },
        savedObjectsTagging,
      });
      if (!created) return;
      if (isLegacy) onCreate?.(created);
      onSaved(created, savedFrom);
    } catch (error) {
      reportSaveError(error);
    } finally {
      setIsSaving(false);
    }
  };

  const saveChanges = async (savedId: string) => {
    const savedFrom = draft;
    setIsSaving(true);
    try {
      // The API replaces the whole item, so keep what the editor doesn't change.
      const { id, data } = await client.update(savedId, {
        ...savedItem.data,
        ...fromDraft(savedFrom),
      });
      onSaved({ id, data }, savedFrom);
    } catch (error) {
      reportSaveError(error);
    } finally {
      setIsSaving(false);
    }
  };

  const { id: savedId } = savedItem;
  const save = savedId === undefined ? saveAsNewItem : () => saveChanges(savedId);

  const onClose = () => {
    if (canSave && isDirty) {
      setIsDiscardConfirmOpen(true);
      return;
    }
    closeFlyout();
  };

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="m">
              <h2 id={ariaLabelledBy}>
                {i18n.translate('visTypeVega.libraryEditor.editTitle', {
                  defaultMessage: 'Edit Vega visualization: {title}',
                  values: { title: savedItem.data.title },
                })}
              </h2>
            </EuiTitle>
          </EuiFlexItem>
          {canSave ? null : (
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={i18n.translate('visTypeVega.libraryEditor.readOnlyTooltip', {
                  defaultMessage: 'Unable to save visualizations to the library',
                })}
              >
                <EuiBadge
                  tabIndex={0}
                  color="hollow"
                  iconType="lock"
                  data-test-subj="vegaLibraryEditorReadOnlyBadge"
                >
                  {i18n.translate('visTypeVega.libraryEditor.readOnlyBadge', {
                    defaultMessage: 'Read only',
                  })}
                </EuiBadge>
              </EuiToolTip>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        {isLegacy ? (
          <>
            <EuiSpacer size="s" />
            <KbnWarningCallout
              size="s"
              title={legacyCalloutTitle}
              data-test-subj="vegaLibraryEditorLegacyCallout"
            />
          </>
        ) : null}
      </EuiFlyoutHeader>
      <EuiFlyoutBody data-test-subj="vegaLibraryEditorBody" css={vegaEditorFlyoutBodyCss}>
        <VegaEditorBody
          SearchBar={SearchBar}
          specDataViews={specDataViews}
          defaultDataView={defaultDataView}
          query={draft.query}
          filters={draft.filters}
          onQueryChange={(query) => {
            setDraft((current) => ({ ...current, query }));
            onPreview?.(fromDraft({ ...previewedSpec, query, filters: draft.filters }));
          }}
          onFiltersChange={(filters) => {
            setDraft((current) => ({ ...current, filters }));
            onPreview?.(fromDraft({ ...previewedSpec, query: draft.query, filters }));
          }}
          spec={draft.spec}
          initialFormat={initialDraft.format}
          onSpecChange={(spec) => setDraft((current) => ({ ...current, spec }))}
          onFormatChange={(format) => setDraft((current) => ({ ...current, format }))}
        />
      </EuiFlyoutBody>
      <ManagedEditorFooter
        onCancel={onClose}
        cancelButtonLabel={closeLabel}
        cancelButtonDataTestSubj="vegaLibraryEditorCloseButton"
        previewAction={{
          onPreview: () => {
            setPreviewedSpec({ spec: draft.spec, format: draft.format });
            if (onPreview) {
              onPreview(fromDraft(draft));
            } else {
              setIsPreviewOpen(true);
            }
          },
          // Also reopens a closed preview flyout.
          isEnabled: canPreview || (!onPreview && !isPreviewOpen),
          'data-test-subj': 'vegaLibraryEditorPreviewButton',
        }}
        hideSave={!canSave}
        onSave={save}
        saveButtonLabel={saveLabel}
        isSaveDisabled={(!isLegacy && !isDirty) || hasTooManyFilters(draft.filters)}
        isSaving={isSaving}
        saveButtonDataTestSubj="vegaLibraryEditorSaveButton"
        saveMenuItems={
          // Save already creates a new item from legacy content.
          allowSaveAsNew && !isLegacy
            ? [
                {
                  name: i18n.translate('visTypeVega.libraryEditor.saveAsNewButtonLabel', {
                    defaultMessage: 'Save as new…',
                  }),
                  onClick: saveAsNewItem,
                  disabled: hasTooManyFilters(draft.filters),
                  'data-test-subj': 'vegaLibraryEditorSaveAsNewButton',
                },
              ]
            : undefined
        }
      />
      {isPreviewOpen ? (
        <EmbeddableEditorPreview<VegaByValueState, VegaPreviewApi, VegaPreviewParentApi>
          type={VEGA_EMBEDDABLE_TYPE}
          serializedState={previewState}
          getParentApi={getPreviewParentApi}
          onClose={() => setIsPreviewOpen(false)}
          toolbar={
            // Placed like the date picker in the unified search bar.
            <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
              <EuiFlexItem grow={false}>
                <PreviewTimePicker
                  core={core}
                  timeRange={timeRange}
                  onTimeRangeChange={(next) => timefilter.setTime(next)}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          }
        />
      ) : null}
      {isDiscardConfirmOpen ? (
        <EuiConfirmModal
          aria-labelledby="vegaLibraryEditorDiscardTitle"
          title={i18n.translate('visTypeVega.libraryEditor.discardModalTitle', {
            defaultMessage: 'Discard unsaved changes?',
          })}
          titleProps={{ id: 'vegaLibraryEditorDiscardTitle' }}
          onCancel={() => setIsDiscardConfirmOpen(false)}
          onConfirm={() => {
            setIsDiscardConfirmOpen(false);
            closeFlyout();
          }}
          cancelButtonText={i18n.translate('visTypeVega.libraryEditor.discardModalKeepEditing', {
            defaultMessage: 'Keep editing',
          })}
          confirmButtonText={i18n.translate('visTypeVega.libraryEditor.discardModalConfirm', {
            defaultMessage: 'Discard changes',
          })}
          buttonColor="danger"
          defaultFocusedButton="cancel"
          data-test-subj="vegaLibraryEditorDiscardModal"
        >
          <p>
            {i18n.translate('visTypeVega.libraryEditor.discardModalDescription', {
              defaultMessage: "You can't recover unsaved changes.",
            })}
          </p>
        </EuiConfirmModal>
      ) : null}
    </>
  );
};
