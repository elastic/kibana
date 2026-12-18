/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { EuiButtonIcon } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { TraceFlyout } from './trace_flyout';

const ariaLabel = i18n.translate('xpack.agentBuilder.response.traceButton.ariaLabel', {
  defaultMessage: 'View Trace',
});

interface TraceButtonProps {
  traceId: string;
}

export const TraceButton: React.FC<TraceButtonProps> = ({ traceId }) => {
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);

  const openFlyout = useCallback(() => setIsFlyoutOpen(true), []);
  const closeFlyout = useCallback(() => setIsFlyoutOpen(false), []);

  return (
    <>
      <EuiButtonIcon
        iconType="chartWaterfall"
        color="text"
        size="xs"
        aria-label={ariaLabel}
        onClick={openFlyout}
        data-test-subj="roundTraceButton"
        {...getEbtProps({
          element: AGENT_BUILDER_UI_EBT.element.pageContent,
          action: AGENT_BUILDER_UI_EBT.action.conversation.VIEW_TRACE,
          detail: 'conversation',
        })}
      />
      {isFlyoutOpen && <TraceFlyout traceId={traceId} onClose={closeFlyout} />}
    </>
  );
};
