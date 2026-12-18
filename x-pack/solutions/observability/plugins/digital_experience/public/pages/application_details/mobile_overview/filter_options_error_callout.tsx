/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { RETRY_LABEL } from '../../../components/load_error_prompt';
import { httpErrorMessage } from '../../../utils/http_error_message';

const FILTER_OPTIONS_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.filterOptionsError',
  { defaultMessage: "Couldn't load the values to filter by, so the filters have none to pick" }
);

/** Why a mobile tab's filters have no values to pick, with a retry; nothing while they reload. */
export const FilterOptionsErrorCallout = ({
  error,
  isLoading,
  onRetry,
}: {
  error: Error | undefined;
  isLoading: boolean;
  onRetry: () => void;
}) =>
  error && !isLoading ? (
    <>
      <KbnWarningCallout
        data-test-subj="digitalExperienceMobileFilterOptionsError"
        size="s"
        title={FILTER_OPTIONS_ERROR_TITLE}
        text={httpErrorMessage(error)}
        actionProps={{
          primary: {
            children: RETRY_LABEL,
            onClick: onRetry,
            'data-test-subj': 'digitalExperienceMobileFilterOptionsRetry',
          },
        }}
      />
      <EuiSpacer size="m" />
    </>
  ) : null;
