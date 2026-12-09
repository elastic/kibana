/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import {
  SESSIONS_LOOKBACK_DAYS,
  isWithinSessionsRetention,
  type SessionsStatus,
} from '../../../../common/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { useFormatters } from '../../../hooks/use_formatters';
import {
  EnableSessionsPrompt,
  SessionsFreshness,
  SessionsStatusCallout,
  setUpByOthersText,
} from '../../sessions/components/sessions_status_prompts';

/**
 * What the mobile session summaries can't show: that they aren't set up, are being built, need
 * attention or don't reach back as far as the time range, and up to when they hold events.
 */
export function MobileSummariesCallout({
  status,
  rangeStart,
  compare,
}: {
  status: SessionsStatus | undefined;
  rangeStart: number;
  compare: boolean;
}) {
  const formatters = useFormatters();
  const { enable, enabling, enableError } = useSessionsStatus();
  if (!status) {
    return null;
  }

  const { installed, rebuilding, retentionDays, canEnable, canManage, autoEnable } = status;
  const now = Date.now();
  const isBeyondRetention = installed && !isWithinSessionsRetention(rangeStart, retentionDays, now);
  // The previous period is as long as the range, and ends where it starts.
  const previousStart = rangeStart - (now - rangeStart);
  const hasNoComparison =
    installed && compare && !isWithinSessionsRetention(previousStart, retentionDays, now);
  const isBuilt = installed && !rebuilding;
  const isHealthy =
    isBuilt && status.health === 'healthy' && !status.disabled && !status.apiKeyInvalid;

  const renderState = () => {
    if (!installed) {
      if (!canEnable) {
        return (
          <>
            <KbnInfoCallout
              data-test-subj="digitalExperienceMobileSummariesNotSetUp"
              size="s"
              title={i18n.translate('xpack.digitalExperience.mobile.summaries.notSetUpTitle', {
                defaultMessage: 'Mobile sessions are not set up',
              })}
              text={`${i18n.translate('xpack.digitalExperience.mobile.summaries.notSetUpText', {
                defaultMessage:
                  'Mobile data is read from sessions, so it is missing until they are set up.',
              })} ${setUpByOthersText(status.setUpBlocker)}`}
            />
            <EuiSpacer size="m" />
          </>
        );
      }
      // Set up by itself when the app can, so there is nothing to ask for.
      return autoEnable ? null : (
        <>
          <EnableSessionsPrompt
            canEnable={canEnable}
            onEnable={enable}
            enabling={enabling}
            enableError={enableError}
            setUpBlocker={status.setUpBlocker}
          />
          <EuiSpacer size="m" />
        </>
      );
    }
    if (rebuilding) {
      return (
        <>
          <KbnInfoCallout
            data-test-subj="digitalExperienceMobileSummariesRebuilding"
            size="s"
            title={i18n.translate('xpack.digitalExperience.mobile.summaries.rebuildingTitle', {
              defaultMessage: 'Building mobile sessions',
            })}
            text={i18n.translate('xpack.digitalExperience.mobile.summaries.rebuildingText', {
              defaultMessage:
                'Mobile data is read from sessions, which are being built from up to {days} days of data. Until then, it may be missing or incomplete.',
              values: { days: SESSIONS_LOOKBACK_DAYS },
            })}
          />
          <EuiSpacer size="m" />
        </>
      );
    }
    return (
      <SessionsStatusCallout
        status={status}
        canEnable={canEnable}
        canManage={canManage}
        onEnable={enable}
        enabling={enabling}
        enableError={enableError}
      />
    );
  };

  return (
    <>
      {renderState()}
      {isBeyondRetention && (
        <>
          <KbnInfoCallout
            data-test-subj="digitalExperienceMobileSummariesRetention"
            size="s"
            title={i18n.translate('xpack.digitalExperience.mobile.summaries.retentionTitle', {
              defaultMessage:
                'Mobile sessions are kept for {days} days, so sessions before {earliest} are missing from this time range.',
              values: {
                days: retentionDays,
                earliest: formatters.formatDate(now - retentionDays * 24 * 60 * 60 * 1000),
              },
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {hasNoComparison && (
        <>
          <KbnInfoCallout
            data-test-subj="digitalExperienceMobileSummariesNoComparison"
            size="s"
            title={i18n.translate('xpack.digitalExperience.mobile.summaries.noComparisonTitle', {
              defaultMessage:
                'The previous period starts before the {days} days mobile sessions are kept, so there is nothing to compare with.',
              values: { days: retentionDays },
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {isHealthy && <SessionsFreshness status={status} formatters={formatters} />}
    </>
  );
}
