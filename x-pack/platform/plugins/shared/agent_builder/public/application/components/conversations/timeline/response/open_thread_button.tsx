/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import type {
  OpenThreadState,
  ThreadCut,
} from '../../../../context/open_thread/open_thread_context';

/** Pending a dedicated EUI icon for threads. */
export const THREAD_ICON = 'comment';

const label = i18n.translate('xpack.agentBuilder.responseActions.openThread', {
  defaultMessage: 'Start new thread from here',
});

interface OpenThreadButtonProps {
  cut: ThreadCut;
  openThreadState: OpenThreadState;
}

export const OpenThreadButton: React.FC<OpenThreadButtonProps> = ({
  cut,
  openThreadState: { openThread, isPending, pendingCutEventId },
}) => (
  <EuiToolTip content={label} disableScreenReaderOutput>
    <EuiButtonIcon
      iconType={THREAD_ICON}
      aria-label={label}
      color="text"
      isLoading={pendingCutEventId === cut.cutEventId}
      isDisabled={isPending}
      onClick={() => openThread(cut)}
      data-test-subj="agentBuilderOpenThreadButton"
      {...getEbtProps({
        element: AGENT_BUILDER_UI_EBT.element.pageContent,
        action: AGENT_BUILDER_UI_EBT.action.conversation.OPEN_THREAD,
        detail: 'conversation',
      })}
    />
  </EuiToolTip>
);
