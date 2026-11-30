/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiEmptyPrompt, EuiLoadingSpinner } from '@elastic/eui';
import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { getSecretsErrorMessage } from './api';
import type { SecretsHttpError } from './api';
import { SecretsTable } from './secrets_table';
import { useSecrets } from './hooks';

const HTTP_FORBIDDEN = 403;
const HTTP_UNAVAILABLE = 503;

const SecretsLoadError = ({ error }: { error: SecretsHttpError }) => {
  const status = error.response?.status;
  if (status === HTTP_UNAVAILABLE) {
    return (
      <KbnWarningCallout
        announceOnMount
        title={i18n.translate('xpack.secretsUi.unavailableTitle', {
          defaultMessage: 'Secrets are not available',
        })}
        data-test-subj="secretsUnavailable"
      >
        {getSecretsErrorMessage(error)}
      </KbnWarningCallout>
    );
  }
  return (
    <KbnDangerCallout
      announceOnMount
      title={
        status === HTTP_FORBIDDEN
          ? i18n.translate('xpack.secretsUi.forbiddenTitle', {
              defaultMessage: 'You do not have access to the secrets',
            })
          : i18n.translate('xpack.secretsUi.loadErrorTitle', {
              defaultMessage: 'The secrets could not be loaded',
            })
      }
      data-test-subj="secretsLoadError"
    >
      {getSecretsErrorMessage(error)}
    </KbnDangerCallout>
  );
};

/** Lists the secrets of the feature. Must be rendered within a `SecretsUiProvider`. */
export const SecretsManagement = () => {
  const { data, error, isLoading } = useSecrets();
  const secrets = useMemo(() => [...(data?.secrets ?? [])], [data]);

  if (isLoading) {
    return <EuiLoadingSpinner size="l" data-test-subj="secretsLoading" />;
  }
  if (error) {
    return <SecretsLoadError error={error} />;
  }
  if (secrets.length === 0) {
    return (
      <EuiEmptyPrompt
        iconType="lock"
        title={
          <h2>
            {i18n.translate('xpack.secretsUi.emptyTitle', { defaultMessage: 'No secrets yet' })}
          </h2>
        }
        body={
          <p>
            {i18n.translate('xpack.secretsUi.emptyBody', {
              defaultMessage:
                'A secret keeps a sensitive value, such as an API key, out of where it is used. It is referred to by name.',
            })}
          </p>
        }
        data-test-subj="secretsEmptyState"
      />
    );
  }
  return <SecretsTable secrets={secrets} />;
};
