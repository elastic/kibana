/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { EuiLink } from '@elastic/eui';
import {
  BrowserUnexpectedlyClosedError,
  KibanaStoppedUnexpectedlyError,
  PdfWorkerOutOfMemoryError,
} from '@kbn/reporting-common/errors';

const NOT_RETRIED_ERRORS = [
  BrowserUnexpectedlyClosedError,
  KibanaStoppedUnexpectedlyError,
  PdfWorkerOutOfMemoryError,
];

interface FailedReport {
  errorCode?: string;
  attempts?: number;
  maxAttempts?: number;
}

export const sharedI18nTexts = {
  /** The message for a failure that is not retried, which a report only stores as an error code. */
  notRetriedError: ({ errorCode, attempts, maxAttempts }: FailedReport): string | undefined => {
    const NotRetriedError = NOT_RETRIED_ERRORS.find(({ code }) => code === errorCode);
    if (!NotRetriedError) {
      return undefined;
    }

    const errorMessage = new NotRetriedError().humanFriendlyMessage();
    // Reports that failed before these errors stopped being retried used all of their attempts.
    const wasNotRetried = attempts != null && maxAttempts != null && attempts < maxAttempts;

    if (!wasNotRetried) {
      return errorMessage;
    }

    // A report gets one retry after Kibana stopped, so it has been retried by the time it fails.
    return NotRetriedError === KibanaStoppedUnexpectedlyError
      ? i18n.translate('xpack.reporting.reports.notRetriedAfterAttemptErrorMessage', {
          defaultMessage:
            '{errorMessage} The report was not retried after attempt {attempts} of {maxAttempts} because it would likely fail again.',
          values: { errorMessage, attempts, maxAttempts },
        })
      : i18n.translate('xpack.reporting.reports.notRetriedErrorMessage', {
          defaultMessage:
            '{errorMessage} The report was not retried automatically because it would likely fail again.',
          values: { errorMessage },
        });
  },
  cloud: {
    insufficientMemoryError: (helpUrl: string) => (
      <FormattedMessage
        id="xpack.reporting.listing.infoPanel.callout.cloud.insufficientMemoryError"
        defaultMessage="Kibana needs more memory to generate this report. Check {link}."
        values={{
          link: (
            <EuiLink href={helpUrl}>
              {i18n.translate(
                'xpack.reporting.listing.infoPanel.callout.cloud.insufficientMemoryError.urlLink',
                { defaultMessage: 'RAM requirements' }
              )}
            </EuiLink>
          ),
        }}
      />
    ),
  },
};
