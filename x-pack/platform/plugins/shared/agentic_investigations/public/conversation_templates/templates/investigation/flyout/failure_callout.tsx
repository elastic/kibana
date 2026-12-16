/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButton, EuiCallOut, EuiSpacer } from '@elastic/eui';
import type { Investigation } from '@kbn/agentic-investigations-common';
import {
  getInvestigationFailure,
  type InvestigationFailure,
  type InvestigationSummary,
} from '../../../../../common';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { ConnectedCloseInvestigationModal } from '../../../shared/connected_status/connected_close_investigation_modal';
import {
  FAILED_CALLOUT_BODY,
  FAILED_CALLOUT_CLOSE,
  FAILED_CALLOUT_TITLE,
  INCOMPLETE_CALLOUT_BODY,
  INCOMPLETE_CALLOUT_TITLE,
} from '../translations';

interface FailureCalloutProps {
  /** What the query API knows about the investigation. Nothing renders until it has loaded. */
  summary: InvestigationSummary | undefined;
  /** The same investigation as the flyout shows it, for the close modal. */
  investigation: Investigation;
}

/**
 * Tells the user the latest run of an open investigation did not finish. A failed run recorded
 * nothing; an incomplete one leaves the agent's partial output on screen under this callout.
 */
export const FailureCallout: React.FC<FailureCalloutProps> = ({ summary, investigation }) => {
  const failure = summary ? getInvestigationFailure(summary) : undefined;
  return failure ? <FailureCalloutContent failure={failure} investigation={investigation} /> : null;
};

const FailureCalloutContent: React.FC<{
  failure: InvestigationFailure;
  investigation: Investigation;
}> = ({ failure, investigation }) => {
  const [isClosing, setIsClosing] = useState(false);
  const canManage = useCanManageInvestigations();
  const isFailed = failure === 'failed';

  return (
    <>
      <EuiCallOut
        announceOnMount
        color={isFailed ? 'danger' : 'warning'}
        iconType={isFailed ? 'error' : 'warning'}
        title={isFailed ? FAILED_CALLOUT_TITLE : INCOMPLETE_CALLOUT_TITLE}
        data-test-subj={`investigationFailureCallout-${failure}`}
      >
        <p>{isFailed ? FAILED_CALLOUT_BODY : INCOMPLETE_CALLOUT_BODY}</p>
        {canManage && (
          <EuiButton
            size="s"
            color={isFailed ? 'danger' : 'warning'}
            onClick={() => setIsClosing(true)}
            data-test-subj="investigationFailureCalloutClose"
          >
            {FAILED_CALLOUT_CLOSE}
          </EuiButton>
        )}
      </EuiCallOut>
      <EuiSpacer size="m" />
      {isClosing && (
        <ConnectedCloseInvestigationModal
          investigation={investigation}
          onClose={() => setIsClosing(false)}
        />
      )}
    </>
  );
};
