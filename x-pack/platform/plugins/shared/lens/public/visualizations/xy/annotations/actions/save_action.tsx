/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { render, unmountComponentAtNode } from 'react-dom';
import type { EventAnnotationServiceType } from '@kbn/event-annotation-plugin/public';
import type { ToastsStart } from '@kbn/core-notifications-browser';
import type { MountPoint } from '@kbn/core-mount-utils-browser';
import { FormattedMessage } from '@kbn/i18n-react';
import type { OnSaveProps as SavedObjectOnSaveProps } from '@kbn/saved-objects-plugin/public';
import { SavedObjectSaveModal } from '@kbn/saved-objects-plugin/public';
import { KibanaRenderContextProvider } from '@kbn/react-kibana-context-render';
import {
  isQueryAnnotationConfig,
  type EventAnnotationGroupConfig,
} from '@kbn/event-annotation-common';
import { ESQL_TYPE } from '@kbn/data-view-utils';
import { EuiIcon, EuiLink } from '@elastic/eui';
import { type SavedObjectTaggingPluginStart } from '@kbn/saved-objects-tagging-plugin/public';
import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import type {
  LayerAction,
  LensAppServices,
  RegisterLibraryAnnotationGroupFunction,
  LensStartServices as StartServices,
  StateSetter,
} from '@kbn/lens-common';
import type {
  XYByReferenceAnnotationLayerConfig,
  XYAnnotationLayerConfig,
  XYVisualizationState,
} from '../../types';
import {
  getGroupMetadataFromAnnotationLayer,
  isByReferenceAnnotationsLayer,
} from '../../visualization_helpers';

type ModalOnSaveProps = SavedObjectOnSaveProps & { newTags: string[]; closeModal: () => void };

/** @internal exported for testing only */
export const SaveModal = ({
  domElement,
  savedObjectsTagging,
  onSave,
  lastSavedTitle,
  title,
  description,
  tags,
  showCopyOnSave,
  eventAnnotationService,
}: {
  domElement: HTMLDivElement;
  savedObjectsTagging: SavedObjectTaggingPluginStart | undefined;
  onSave: (props: ModalOnSaveProps) => Promise<void>;
  lastSavedTitle: string;
  title: string;
  description: string;
  tags: string[];
  showCopyOnSave: boolean;
  eventAnnotationService: LensAppServices['eventAnnotationService'];
}) => {
  const [selectedTags, setSelectedTags] = useState<string[]>(tags);

  const closeModal = () => unmountComponentAtNode(domElement);

  return (
    <SavedObjectSaveModal
      hasLibraryItemWithTitle={eventAnnotationService.groupExistsWithTitle}
      onSave={async (props) => {
        await onSave({ ...props, closeModal, newTags: selectedTags });
      }}
      onClose={closeModal}
      lastSavedTitle={lastSavedTitle}
      title={title}
      description={description}
      showCopyOnSave={showCopyOnSave}
      objectType={i18n.translate(
        'xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary.objectType',
        { defaultMessage: 'group' }
      )}
      customModalTitle={i18n.translate(
        'xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary.modalTitle',
        {
          defaultMessage: 'Save annotation group to library',
        }
      )}
      showDescription={true}
      confirmButtonLabel={
        <>
          <div>
            <EuiIcon type="save" aria-hidden={true} />
          </div>
          <div>
            {i18n.translate(
              'xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary.confirmButton',
              { defaultMessage: 'Save group' }
            )}
          </div>
        </>
      }
      options={
        savedObjectsTagging ? (
          <savedObjectsTagging.ui.components.SavedObjectSaveModalTagSelector
            initialSelection={selectedTags}
            onTagsSelected={setSelectedTags}
            markOptional
          />
        ) : undefined
      }
    />
  );
};

const saveAnnotationGroupToLibrary = async (
  layer: XYAnnotationLayerConfig,
  {
    newTitle,
    newDescription,
    newTags,
    newCopyOnSave,
  }: Pick<ModalOnSaveProps, 'newTitle' | 'newDescription' | 'newTags' | 'newCopyOnSave'>,
  eventAnnotationService: EventAnnotationServiceType,
  dataViews: DataViewsContract
): Promise<{ id: string; config: EventAnnotationGroupConfig }> => {
  let savedId: string;

  // Only query annotations need the group's data view. A layer without them on an ES|QL chart
  // (an ES|QL data view) is saved as a group with no data view, usable on any chart.
  const hasQueryAnnotations = layer.annotations.some(isQueryAnnotationConfig);
  const dataView = await dataViews.get(layer.indexPatternId).catch((error) => {
    if (hasQueryAnnotations) throw error;
    return undefined;
  });
  const withoutDataView = !hasQueryAnnotations && (!dataView || dataView.type === ESQL_TYPE);

  const saveAsNew = !isByReferenceAnnotationsLayer(layer) || newCopyOnSave;

  const groupConfig: EventAnnotationGroupConfig = {
    annotations: layer.annotations,
    indexPatternId: withoutDataView ? undefined : layer.indexPatternId,
    ignoreGlobalFilters: layer.ignoreGlobalFilters,
    title: newTitle,
    description: newDescription,
    tags: newTags,
    dataViewSpec:
      withoutDataView || !dataView || dataView.isPersisted() ? undefined : dataView.toSpec(false),
  };

  if (saveAsNew) {
    const { id } = await eventAnnotationService.createAnnotationGroup(groupConfig);
    savedId = id;
  } else {
    await eventAnnotationService.updateAnnotationGroup(groupConfig, layer.annotationGroupId);

    savedId = layer.annotationGroupId;
  }

  return { id: savedId, config: groupConfig };
};

/** @internal exported for testing only */
export const onSave = async ({
  state,
  layer,
  setState,
  registerLibraryAnnotationGroup,
  eventAnnotationService,
  toasts,
  modalOnSaveProps: { newTitle, newDescription, newTags, closeModal, newCopyOnSave },
  dataViews,
  goToAnnotationLibrary,
  startServices,
}: {
  state: XYVisualizationState;
  layer: XYAnnotationLayerConfig;
  setState: StateSetter<XYVisualizationState, unknown>;
  registerLibraryAnnotationGroup: (props: {
    id: string;
    group: EventAnnotationGroupConfig;
  }) => void;
  eventAnnotationService: EventAnnotationServiceType;
  toasts: ToastsStart;
  modalOnSaveProps: ModalOnSaveProps;
  dataViews: DataViewsContract;
  goToAnnotationLibrary: () => Promise<void>;
  startServices: StartServices;
}) => {
  let savedInfo: Awaited<ReturnType<typeof saveAnnotationGroupToLibrary>>;
  try {
    savedInfo = await saveAnnotationGroupToLibrary(
      layer,
      { newTitle, newDescription, newTags, newCopyOnSave },
      eventAnnotationService,
      dataViews
    );

    // add new group to state
    registerLibraryAnnotationGroup({
      id: savedInfo.id,
      group: savedInfo.config,
    });
  } catch (err) {
    toasts.addError(err, {
      title: i18n.translate(
        'xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary.errorToastTitle',
        {
          defaultMessage: 'Failed to save "{title}"',
          values: {
            title: newTitle,
          },
        }
      ),
    });

    return;
  }

  const newLayer: XYByReferenceAnnotationLayerConfig = {
    ...layer,
    annotationGroupId: savedInfo.id,
    __lastSaved: savedInfo.config,
  };

  setState({
    ...state,
    layers: state.layers.map((existingLayer) =>
      existingLayer.layerId === newLayer.layerId ? newLayer : existingLayer
    ),
  });

  closeModal();

  toasts.addSuccess({
    title: i18n.translate(
      'xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary.successToastTitle',
      {
        defaultMessage: 'Saved "{title}"',
        values: {
          title: newTitle,
        },
      }
    ),
    text: ((element) => {
      render(
        <KibanaRenderContextProvider {...startServices}>
          <FormattedMessage
            id="xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary.successToastBody"
            defaultMessage="View or manage in the {link}."
            values={{
              link: (
                <EuiLink
                  data-test-subj="lnsAnnotationLibraryLink"
                  onClick={() => goToAnnotationLibrary()}
                >
                  {i18n.translate(
                    'xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary.annotationLibrary',
                    {
                      defaultMessage: 'annotation library',
                    }
                  )}
                </EuiLink>
              ),
            }}
          />
        </KibanaRenderContextProvider>,
        element
      );
      return () => unmountComponentAtNode(element);
    }) as MountPoint,
  });
};

export const getSaveLayerAction = ({
  state,
  layer,
  setState,
  registerLibraryAnnotationGroup,
  eventAnnotationService,
  toasts,
  savedObjectsTagging,
  dataViews,
  goToAnnotationLibrary,
  startServices,
}: {
  state: XYVisualizationState;
  layer: XYAnnotationLayerConfig;
  setState: StateSetter<XYVisualizationState, unknown>;
  registerLibraryAnnotationGroup: RegisterLibraryAnnotationGroupFunction;
  eventAnnotationService: EventAnnotationServiceType;
  toasts: ToastsStart;
  savedObjectsTagging?: SavedObjectTaggingPluginStart;
  dataViews: DataViewsContract;
  goToAnnotationLibrary: () => Promise<void>;
  startServices: StartServices;
}): LayerAction => {
  const neverSaved = !isByReferenceAnnotationsLayer(layer);

  const displayName = i18n.translate(
    'xpack.lens.xyChart.annotations.saveAnnotationGroupToLibrary',
    {
      defaultMessage: 'Save to library',
    }
  );

  return {
    displayName,
    description: i18n.translate(
      'xpack.lens.xyChart.annotations.addAnnotationGroupToLibraryDescription',
      { defaultMessage: 'Saves annotation group as separate saved object' }
    ),
    execute: async (domElement) => {
      if (domElement) {
        const metadata = getGroupMetadataFromAnnotationLayer(layer);

        render(
          <KibanaRenderContextProvider {...startServices}>
            <SaveModal
              eventAnnotationService={eventAnnotationService}
              domElement={domElement}
              savedObjectsTagging={savedObjectsTagging}
              lastSavedTitle={''}
              onSave={async (props) => {
                await onSave({
                  state,
                  layer,
                  setState,
                  registerLibraryAnnotationGroup,
                  eventAnnotationService,
                  toasts,
                  modalOnSaveProps: props,
                  dataViews,
                  goToAnnotationLibrary,
                  startServices,
                });
              }}
              {...metadata}
              showCopyOnSave={!neverSaved}
            />
          </KibanaRenderContextProvider>,
          domElement
        );
      }
    },
    icon: 'save',
    isCompatible: true,
    'data-test-subj': 'lnsXY_annotationLayer_saveToLibrary',
    order: 100,
    showOutsideList: false,
  };
};
