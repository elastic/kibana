/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiTextColor,
  useEuiTheme,
} from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useQueryClient } from '@kbn/react-query';
import type { Investigation } from '@kbn/agentic-investigations-common';
import {
  getInvestigationFailure,
  type InvestigationFailure,
  type InvestigationSummary,
} from '../../../../../common';
import { investigationQueryKeys } from '../../../../investigations/query_keys';
import type { InvestigationRetry } from '../../../../types';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { ConnectedCloseInvestigationModal } from '../../../shared/connected_status/connected_close_investigation_modal';
import {
  FAILED_CALLOUT_BODY,
  FAILED_CALLOUT_CLOSE,
  FAILED_CALLOUT_RETRY,
  FAILED_CALLOUT_RETRY_ERROR,
  FAILED_CALLOUT_RETRY_STARTED,
  FAILED_CALLOUT_RETRYING,
  FAILED_CALLOUT_TITLE,
  INCOMPLETE_CALLOUT_BODY,
  INCOMPLETE_CALLOUT_TITLE,
} from '../translations';

const RETRY_REFRESH_INTERVAL_MS = 2_000;
const RETRY_GIVE_UP_MS = 60_000;

interface FailureCalloutProps {
  /** What the query API knows about the investigation. Nothing renders until it has loaded. */
  summary: InvestigationSummary | undefined;
  /** The same investigation as the flyout shows it, for the close modal. */
  investigation: Investigation;
  /** Runs the investigation again. Without it, the callout offers no Retry. */
  retry?: InvestigationRetry;
}

/**
 * Tells the user the latest run of an open investigation did not finish. A failed run recorded
 * nothing; an incomplete one leaves the agent's partial output on screen under this callout.
 */
export const FailureCallout: React.FC<FailureCalloutProps> = ({
  summary,
  investigation,
  retry,
}) => {
  const failure = summary ? getInvestigationFailure(summary) : undefined;
  return failure ? (
    <FailureCalloutContent failure={failure} investigation={investigation} retry={retry} />
  ) : null;
};

const FailureCalloutContent: React.FC<{
  failure: InvestigationFailure;
  investigation: Investigation;
  retry?: InvestigationRetry;
}> = ({ failure, investigation, retry }) => {
  const { euiTheme } = useEuiTheme();
  const [isClosing, setIsClosing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const queryClient = useQueryClient();
  const { services } = useKibana<CoreStart>();
  const canManage = useCanManageInvestigations();
  const isFailed = failure === 'failed';
  const investigationId = investigation.conversationId ?? investigation.id;

  // The run takes a few seconds to show as in progress (it records itself once it starts), so the
  // callout keeps showing the retry until it unmounts, which it does once the run is reported
  // running. The timeout covers a run that never starts.
  useEffect(() => {
    if (!isRetrying) return;
    const refresh = setInterval(() => {
      void queryClient.invalidateQueries({
        queryKey: investigationQueryKeys.detail(investigationId),
      });
    }, RETRY_REFRESH_INTERVAL_MS);
    const giveUp = setTimeout(() => setIsRetrying(false), RETRY_GIVE_UP_MS);
    return () => {
      clearInterval(refresh);
      clearTimeout(giveUp);
    };
  }, [investigationId, isRetrying, queryClient]);

  const handleRetry = useCallback(async () => {
    if (!retry) return;
    setIsRetrying(true);
    try {
      await retry(investigationId);
      services.notifications?.toasts.addSuccess({ title: FAILED_CALLOUT_RETRY_STARTED });
    } catch (error) {
      setIsRetrying(false);
      services.notifications?.toasts.addError(error as Error, {
        title: FAILED_CALLOUT_RETRY_ERROR,
      });
    }
  }, [investigationId, retry, services.notifications?.toasts]);

  return (
    <>
      <EuiCallOut
        announceOnMount
        color={isFailed ? 'danger' : 'warning'}
        iconType={isFailed ? 'errorFill' : 'warningFill'}
        // One line: the bold title, then the explanation in regular weight.
        title={
          <>
            {isFailed ? FAILED_CALLOUT_TITLE : INCOMPLETE_CALLOUT_TITLE}
            <EuiTextColor color="subdued" css={{ fontWeight: euiTheme.font.weight.regular }}>
              {' • '}
              {isFailed ? FAILED_CALLOUT_BODY : INCOMPLETE_CALLOUT_BODY}
            </EuiTextColor>
          </>
        }
        data-test-subj={`investigationFailureCallout-${failure}`}
      >
        {canManage && (
          <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
            {retry && (
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  color={isFailed ? 'danger' : 'warning'}
                  isLoading={isRetrying}
                  isDisabled={isRetrying}
                  onClick={handleRetry}
                  data-test-subj="investigationFailureCalloutRetry"
                >
                  {isRetrying ? FAILED_CALLOUT_RETRYING : FAILED_CALLOUT_RETRY}
                </EuiButton>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                color={isFailed ? 'danger' : 'warning'}
                onClick={() => setIsClosing(true)}
                data-test-subj="investigationFailureCalloutClose"
              >
                {FAILED_CALLOUT_CLOSE}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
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
