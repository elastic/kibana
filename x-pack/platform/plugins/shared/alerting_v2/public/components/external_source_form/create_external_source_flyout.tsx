/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';
import type { ExternalSourceResponse } from '@kbn/alerting-v2-schemas';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React, { useCallback, useState } from 'react';
import { FormProvider } from 'react-hook-form';
import {
  ALERTS_PRIVILEGE_LABEL,
  CONNECTORS_PRIVILEGE_LABEL,
  useCanCreateExternalSource,
} from '../../hooks/use_can_create_external_source';
import { useCreateExternalSource } from '../../hooks/use_create_external_source';
import { useRotateExternalSourceToken } from '../../hooks/use_rotate_external_source_token';
import { ExternalSourceCredentials } from './external_source_credentials';
import { ExternalSourceForm } from './external_source_form';
import { toCreatePayload } from './form_utils';
import type { ExternalSourceFormValues } from './types';
import { useExternalSourceForm } from './use_external_source_form';

const FLYOUT_TITLE_ID = 'externalSourceFlyoutTitle';

interface CreateExternalSourceFlyoutProps {
  onClose: () => void;
  onDone: () => void;
}

export const CreateExternalSourceFlyout = ({
  onClose,
  onDone,
}: CreateExternalSourceFlyoutProps) => {
  const { canWriteAlerts, canCreateConnectors } = useCanCreateExternalSource();
  const { mutateAsync: createExternalSource, isLoading: isCreating } = useCreateExternalSource();
  const { mutateAsync: rotateToken, isLoading: isGeneratingToken } = useRotateExternalSourceToken();
  const [created, setCreated] = useState<ExternalSourceResponse | undefined>();
  const [ingestToken, setIngestToken] = useState<string | undefined>();

  const generateToken = useCallback(
    async (connectorId: string) => {
      const result = await rotateToken(connectorId).catch(() => undefined);
      if (result) {
        setIngestToken(result.ingestToken);
      }
    },
    [rotateToken]
  );

  const connect = useCallback(
    async (values: ExternalSourceFormValues) => {
      const source = await createExternalSource(toCreatePayload(values)).catch(() => undefined);
      if (!source) {
        return;
      }
      setCreated(source);
      await generateToken(source.connector_id);
    },
    [createExternalSource, generateToken]
  );

  const { methods, handleSubmit, canSubmit } = useExternalSourceForm({ onSubmit: connect });

  const missingPrivileges = [
    ...(canWriteAlerts ? [] : [ALERTS_PRIVILEGE_LABEL]),
    ...(canCreateConnectors ? [] : [CONNECTORS_PRIVILEGE_LABEL]),
  ];
  const isBusy = isCreating || isGeneratingToken;

  const handleClose = () => {
    if (isBusy) {
      return;
    }
    if (created) {
      onDone();
      return;
    }
    onClose();
  };

  return (
    <EuiFlyout
      onClose={handleClose}
      aria-labelledby={FLYOUT_TITLE_ID}
      size="s"
      ownFocus
      outsideClickCloses={isBusy ? false : undefined}
      hideCloseButton={isBusy}
      data-test-subj="externalSourceFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m" id={FLYOUT_TITLE_ID}>
          <h2 data-test-subj="externalSourceFlyoutTitle">
            {created ? (
              <FormattedMessage
                id="xpack.alertingV2.externalSources.flyout.credentialsTitle"
                defaultMessage="Connect your source"
              />
            ) : (
              <FormattedMessage
                id="xpack.alertingV2.externalSources.flyout.title"
                defaultMessage="Connect source"
              />
            )}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {created ? (
          <ExternalSourceCredentials
            type={created.type}
            connectorId={created.connector_id}
            ingestToken={ingestToken}
            isGeneratingToken={isGeneratingToken}
            onGenerateToken={() => generateToken(created.connector_id)}
          />
        ) : (
          <>
            {missingPrivileges.length > 0 && (
              <>
                <KbnWarningCallout
                  announceOnMount
                  data-test-subj="externalSourceMissingPrivileges"
                  title={i18n.translate(
                    'xpack.alertingV2.externalSources.flyout.missingPrivilegesTitle',
                    { defaultMessage: 'You need more privileges to connect a source' }
                  )}
                >
                  <p>
                    <FormattedMessage
                      id="xpack.alertingV2.externalSources.flyout.missingPrivilegesDescription"
                      defaultMessage="Ask your administrator for these privileges:"
                    />
                  </p>
                  <ul>
                    {missingPrivileges.map((privilege) => (
                      <li key={privilege}>{privilege}</li>
                    ))}
                  </ul>
                </KbnWarningCallout>
                <EuiSpacer size="m" />
              </>
            )}
            <FormProvider {...methods}>
              <ExternalSourceForm isDisabled={isCreating || missingPrivileges.length > 0} />
            </FormProvider>
          </>
        )}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        {created ? (
          <EuiFlexGroup justifyContent="flexEnd">
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                onClick={handleClose}
                isDisabled={isBusy}
                data-test-subj="externalSourceDoneButton"
              >
                <FormattedMessage
                  id="xpack.alertingV2.externalSources.flyout.done"
                  defaultMessage="Done"
                />
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          <EuiFlexGroup justifyContent="spaceBetween">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                onClick={handleClose}
                isDisabled={isCreating}
                data-test-subj="externalSourceCancelButton"
              >
                <FormattedMessage
                  id="xpack.alertingV2.externalSources.flyout.cancel"
                  defaultMessage="Cancel"
                />
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                onClick={handleSubmit}
                isLoading={isCreating}
                isDisabled={!canSubmit || missingPrivileges.length > 0}
                data-test-subj="externalSourceSubmitButton"
              >
                <FormattedMessage
                  id="xpack.alertingV2.externalSources.flyout.connect"
                  defaultMessage="Connect"
                />
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
