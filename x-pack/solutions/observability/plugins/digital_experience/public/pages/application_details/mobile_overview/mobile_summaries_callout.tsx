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

/** Why mobile data may be missing or incomplete: its summaries aren't set up yet or are being built. */
export function MobileSummariesCallout({ status }: { status: SessionsStatus | undefined }) {
  if (!status || (status.installed && !status.rebuilding)) {
    return null;
  }
  return (
    <>
      <KbnInfoCallout
        data-test-subj={
          status.installed
            ? 'digitalExperienceMobileSummariesRebuilding'
            : 'digitalExperienceMobileSummariesNotSetUp'
        }
        size="s"
        title={
          status.installed
            ? i18n.translate('xpack.digitalExperience.mobile.summaries.rebuildingTitle', {
                defaultMessage: 'Building mobile sessions',
              })
            : i18n.translate('xpack.digitalExperience.mobile.summaries.notSetUpTitle', {
                defaultMessage: 'Mobile sessions are not set up',
              })
        }
        text={
          status.installed
            ? i18n.translate('xpack.digitalExperience.mobile.summaries.rebuildingText', {
                defaultMessage:
                  'Mobile data is read from sessions, which are being built from up to {days} days of data. Until then, it may be missing or incomplete.',
                values: { days: SESSIONS_LOOKBACK_DAYS },
              })
            : i18n.translate('xpack.digitalExperience.mobile.summaries.notSetUpText', {
                defaultMessage:
                  'Mobile data is read from sessions, which are set up automatically when you have the privileges to. Until then, it is missing.',
              })
        }
      />
      <EuiSpacer size="m" />
    </>
  );
}
