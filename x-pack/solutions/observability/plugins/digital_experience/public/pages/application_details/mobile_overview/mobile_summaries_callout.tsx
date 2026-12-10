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
import { SESSIONS_LOOKBACK_DAYS, type SessionsStatus } from '../../../../common/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { useFormatters } from '../../../hooks/use_formatters';
import {
  EnableSessionsPrompt,
  SessionsFreshness,
  SessionsRetentionCallout,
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
  hasNoComparison = false,
}: {
  status: SessionsStatus | undefined;
  rangeStart: number;
  /** Compare is on and the KPIs came back without a previous period. */
  hasNoComparison?: boolean;
}) {
  const formatters = useFormatters();
  const { enable, enabling, enableError } = useSessionsStatus();
  if (!status) {
    return null;
  }

  const { installed, rebuilding, retentionDays, canEnable, canManage, autoEnable } = status;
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
      // Set up by itself when the app can, unless that failed: then the error and a retry show.
      return autoEnable && !enableError ? null : (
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
    // A build that fails says why and how to recover instead, as the status callout does.
    if (rebuilding && !status.apiKeyInvalid && status.health !== 'degraded') {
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
      {/* While building, the callout above already says the data may be missing. */}
      {isBuilt && (
        <SessionsRetentionCallout
          retentionDays={retentionDays}
          rangeStart={rangeStart}
          formatters={formatters}
        />
      )}
      {/* A lagging, failing or turned off task drops the comparison too, which the callout above explains. */}
      {isHealthy && hasNoComparison && (
        <>
          <KbnInfoCallout
            data-test-subj="digitalExperienceMobileSummariesNoComparison"
            size="s"
            title={i18n.translate('xpack.digitalExperience.mobile.summaries.noComparisonTitle', {
              defaultMessage: 'No comparison available',
            })}
            text={i18n.translate('xpack.digitalExperience.mobile.summaries.noComparisonText', {
              defaultMessage:
                'Mobile sessions cover the last {days} days and the previous period starts before that, so there is nothing to compare with.',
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
