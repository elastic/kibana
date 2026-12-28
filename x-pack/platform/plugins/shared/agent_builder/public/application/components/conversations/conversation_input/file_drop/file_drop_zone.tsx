/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiIcon, EuiPortal, transparentize, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useFileDrop } from './use_file_drop';

const labels = {
  title: i18n.translate('xpack.agentBuilder.conversationInput.fileDrop.filesTitle', {
    defaultMessage: 'Drop files to attach',
  }),
  refusedTitle: i18n.translate('xpack.agentBuilder.conversationInput.fileDrop.filesRefusedTitle', {
    defaultMessage: "Files can't be attached while the agent is responding",
  }),
};

/** Covers the drop area while files are dragged over it. */
const FileDropOverlay: React.FC<{ area: DOMRect; isRefused: boolean }> = ({ area, isRefused }) => {
  const { euiTheme } = useEuiTheme();
  const textColor = isRefused ? euiTheme.colors.textWarning : euiTheme.colors.textSuccess;

  // It is in a portal, positioned over the drop area, because the page header is sticky and would
  // cover the edge of an element inside the conversation. It sits above the chrome sidebar, which
  // is stacked over flyouts, and below masks and modals.
  const overlayStyles = css`
    position: fixed;
    top: ${area.top}px;
    left: ${area.left}px;
    width: ${area.width}px;
    height: ${area.height}px;
    z-index: ${euiTheme.levels.menu};
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: ${euiTheme.size.s};
    border-radius: ${euiTheme.border.radius.medium};
    background-color: ${
      isRefused
        ? transparentize(euiTheme.colors.warning, 0.16)
        : euiTheme.components.forms.backgroundDropping
    };
    color: ${textColor};
    text-align: center;
    padding: ${euiTheme.size.base};
    /* Lets the drag events through to the conversation below, which owns the drop. */
    pointer-events: none;
  `;

  return (
    <EuiPortal>
      <div css={overlayStyles} data-test-subj="agentBuilderFileDropOverlay">
        <EuiIcon type={isRefused ? 'warning' : 'paperClip'} size="xl" aria-hidden="true" />
        <strong>{isRefused ? labels.refusedTitle : labels.title}</strong>
      </div>
    </EuiPortal>
  );
};

/**
 * Makes the conversation around it take dropped files. It is its own component so that showing and
 * hiding the overlay while files are dragged over does not render the composer again.
 */
export const FileDropZone: React.FC<{
  onDropFiles: (files: File[]) => void;
  disabled: boolean;
  isRefused: boolean;
}> = ({ onDropFiles, disabled, isRefused }) => {
  const { anchorRef, dropArea } = useFileDrop({ onDropFiles, disabled });

  return (
    <>
      <span ref={anchorRef} hidden />
      {dropArea && <FileDropOverlay area={dropArea} isRefused={isRefused} />}
    </>
  );
};
