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
import type { OpenThreadState } from '../../../../context/threads/open_thread_context';
import { THREAD_ICON } from '../../threads/constants';

const label = i18n.translate('xpack.agentBuilder.responseActions.openThread', {
  defaultMessage: 'Start new thread from here',
});

interface CreateThreadButtonProps {
  cutEventId: string;
  openThreadState: OpenThreadState;
}

export const CreateThreadButton = ({
  cutEventId,
  openThreadState: { openThread, isPending, pendingCutEventId },
}: CreateThreadButtonProps) => (
  <EuiToolTip content={label} disableScreenReaderOutput>
    <EuiButtonIcon
      iconType={THREAD_ICON}
      aria-label={label}
      color="text"
      size="xs"
      isLoading={pendingCutEventId === cutEventId}
      isDisabled={isPending}
      onClick={() => openThread(cutEventId)}
      data-test-subj="agentBuilderCreateThreadButton"
      {...getEbtProps({
        element: AGENT_BUILDER_UI_EBT.element.pageContent,
        action: AGENT_BUILDER_UI_EBT.action.conversation.CREATE_THREAD,
        detail: 'conversation',
      })}
    />
  </EuiToolTip>
);
