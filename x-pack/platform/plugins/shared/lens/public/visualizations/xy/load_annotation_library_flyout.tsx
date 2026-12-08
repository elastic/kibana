/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutFooter,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EventAnnotationServiceType } from '@kbn/event-annotation-plugin/public';
import { css } from '@emotion/react';
import { FlyoutContainer } from '../../shared_components/flyout_container';
import type { ExtraAppendLayerArg } from './visualization';

export function LoadAnnotationLibraryFlyout({
  eventAnnotationService,
  isLoadLibraryVisible,
  setLoadLibraryFlyoutVisible,
  addLayer,
  isInlineEditing,
  hideQueryAnnotationGroups = false,
}: {
  isLoadLibraryVisible: boolean;
  /** ES|QL charts have no data view, so they can't use groups with query annotations. */
  hideQueryAnnotationGroups?: boolean;
  setLoadLibraryFlyoutVisible: (visible: boolean) => void;
  eventAnnotationService: EventAnnotationServiceType;
  addLayer: (argument?: ExtraAppendLayerArg) => void;
  isInlineEditing?: boolean;
}) {
  const {
    renderEventAnnotationGroupSavedObjectFinder: EventAnnotationGroupSavedObjectFinder,
    loadAnnotationGroup,
  } = eventAnnotationService || {};
  const { euiTheme } = useEuiTheme();

  return (
    <FlyoutContainer
      customFooter={
        <EuiFlyoutFooter className="lnsDimensionContainer__footer">
          <EuiFlexGroup
            responsive={false}
            gutterSize="s"
            alignItems="center"
            justifyContent="spaceBetween"
          >
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                flush="left"
                size="s"
                iconType="cross"
                onClick={() => {
                  setLoadLibraryFlyoutVisible(false);
                }}
                data-test-subj="lns-indexPattern-loadLibraryCancel"
              >
                {i18n.translate('xpack.lens.loadAnnotationsLibrary.cancel', {
                  defaultMessage: 'Cancel',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlyoutFooter>
      }
      isOpen={Boolean(isLoadLibraryVisible)}
      label={i18n.translate('xpack.lens.editorFrame.loadFromLibrary', {
        defaultMessage: 'Select annotations from library',
      })}
      handleClose={() => {
        setLoadLibraryFlyoutVisible(false);
      }}
      isInlineEditing={isInlineEditing}
    >
      <div
        css={css`
          padding: ${euiTheme.size.base}
          height: 100%;
        `}
      >
        <EventAnnotationGroupSavedObjectFinder
          hideQueryAnnotationGroups={hideQueryAnnotationGroups}
          onChoose={({ id }) => {
            loadAnnotationGroup(id)
              .then((loadedGroup) => {
                addLayer({ ...loadedGroup, annotationGroupId: id });
              })
              .finally(() => setLoadLibraryFlyoutVisible(false));
          }}
          onCreateNew={() => {
            addLayer();
            setLoadLibraryFlyoutVisible(false);
          }}
        />
      </div>
    </FlyoutContainer>
  );
}
