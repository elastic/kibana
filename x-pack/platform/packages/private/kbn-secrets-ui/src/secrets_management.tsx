/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiEmptyPrompt, EuiLoadingSpinner, EuiSpacer } from '@elastic/eui';
import React, { useMemo, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type { SecretMetadata } from '@kbn/secrets';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { getSecretsErrorMessage } from './api';
import type { SecretsHttpError } from './api';
import { DeleteSecretModal } from './delete_secret_modal';
import { SecretFlyout } from './secret_flyout';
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

type SecretFlyoutState = { mode: 'create' } | { mode: 'edit'; secret: SecretMetadata };

/** Lists the secrets of the feature, and creates, edits and deletes them. Must be rendered within a `SecretsUiProvider`. */
export const SecretsManagement = () => {
  const { data, error, isLoading } = useSecrets();
  const [flyout, setFlyout] = useState<SecretFlyoutState | null>(null);
  const [secretToDelete, setSecretToDelete] = useState<SecretMetadata | null>(null);
  const secrets = useMemo(() => [...(data?.secrets ?? [])], [data]);
  // A list that failed to refresh may hold names that are free by now, so the server decides instead.
  const existingNames = useMemo(
    () => (error ? [] : secrets.map(({ name }) => name)),
    [error, secrets]
  );

  if (isLoading) {
    return <EuiLoadingSpinner size="l" data-test-subj="secretsLoading" />;
  }
  if (error && !data) {
    return <SecretsLoadError error={error} />;
  }

  const createSecret = () => setFlyout({ mode: 'create' });

  return (
    <>
      {error ? (
        <>
          <KbnWarningCallout
            announceOnMount
            title={i18n.translate('xpack.secretsUi.refreshErrorTitle', {
              defaultMessage: 'The secrets could not be refreshed, so the list may be out of date',
            })}
            data-test-subj="secretsRefreshError"
          >
            {getSecretsErrorMessage(error)}
          </KbnWarningCallout>
          <EuiSpacer size="m" />
        </>
      ) : null}
      {secrets.length === 0 ? (
        <EuiEmptyPrompt
          iconType="lock"
          title={
            <h2>
              {i18n.translate('xpack.secretsUi.emptyTitle', { defaultMessage: 'No secrets yet' })}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.secretsUi.emptyDescription', {
                defaultMessage:
                  'A secret keeps a sensitive value, such as an API key, out of where it is used. It is referred to by name.',
              })}
            </p>
          }
          actions={
            <EuiButton
              fill
              iconType="plusCircle"
              onClick={createSecret}
              data-test-subj="secretCreateButton"
            >
              {i18n.translate('xpack.secretsUi.createButtonLabel', {
                defaultMessage: 'Create secret',
              })}
            </EuiButton>
          }
          data-test-subj="secretsEmptyState"
        />
      ) : (
        <SecretsTable
          secrets={secrets}
          authors={data?.authors ?? []}
          onCreate={createSecret}
          onEdit={(secret) => setFlyout({ mode: 'edit', secret })}
          onDelete={setSecretToDelete}
        />
      )}
      {flyout ? (
        <SecretFlyout
          secret={flyout.mode === 'edit' ? flyout.secret : undefined}
          existingNames={existingNames}
          onClose={() => setFlyout(null)}
        />
      ) : null}
      {secretToDelete ? (
        <DeleteSecretModal secret={secretToDelete} onClose={() => setSecretToDelete(null)} />
      ) : null}
    </>
  );
};
