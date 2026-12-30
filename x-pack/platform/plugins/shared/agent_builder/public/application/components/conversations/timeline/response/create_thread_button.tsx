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
import { useReportUiClick } from '../../../../hooks/use_report_ui_click';
import { THREAD_ICON } from '../../threads/constants';

const label = i18n.translate('xpack.agentBuilder.responseActions.openThread', {
  defaultMessage: 'Start new thread from here',
});

const ebtAttrs = {
  element: AGENT_BUILDER_UI_EBT.element.pageContent,
  action: AGENT_BUILDER_UI_EBT.action.threads.THREAD_OPEN_FROM_MESSAGE,
  detail: AGENT_BUILDER_UI_EBT.detail.threadOpenFromMessage.AGENT_MESSAGE,
} as const;

interface CreateThreadButtonProps {
  cutEventId: string;
  openThreadState: OpenThreadState;
}

export const CreateThreadButton = ({
  cutEventId,
  openThreadState: { openThread, isPending, pendingCutEventId },
}: CreateThreadButtonProps) => {
  const reportUiClick = useReportUiClick();

  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={THREAD_ICON}
        aria-label={label}
        color="text"
        size="xs"
        isLoading={pendingCutEventId === cutEventId}
        isDisabled={isPending}
        onClick={() => {
          reportUiClick({
            ebt_element: ebtAttrs.element,
            ebt_action: ebtAttrs.action,
            ebt_detail: ebtAttrs.detail,
            element_kind: 'button',
          });
          openThread(cutEventId);
        }}
        data-test-subj="agentBuilderCreateThreadButton"
        {...getEbtProps(ebtAttrs)}
      />
    </EuiToolTip>
  );
};
