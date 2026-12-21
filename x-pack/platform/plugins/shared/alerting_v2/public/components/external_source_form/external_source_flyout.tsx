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
  EuiHorizontalRule,
  EuiTitle,
} from '@elastic/eui';
import type { ExternalSourceResponse } from '@kbn/alerting-v2-schemas';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useCallback, useState } from 'react';
import { FormProvider } from 'react-hook-form';
import { useCreateExternalSource } from '../../hooks/use_create_external_source';
import type { ExternalSourceListItem } from '../../hooks/use_fetch_external_sources';
import { useRotateExternalSourceToken } from '../../hooks/use_rotate_external_source_token';
import { useUpdateExternalSource } from '../../hooks/use_update_external_source';
import { ConfirmExternalSourceClose } from './confirm_external_source_close';
import { ExternalSourceCredentials } from './external_source_credentials';
import { ExternalSourceForm } from './external_source_form';
import { toCreatePayload, toFormState, toUpdatePayload } from './form_utils';
import type { ExternalSourceFormValues } from './types';
import { useExternalSourceForm } from './use_external_source_form';

const FLYOUT_TITLE_ID = 'externalSourceFlyoutTitle';

const FlyoutTitle = ({ isCreated, isEditMode }: { isCreated: boolean; isEditMode: boolean }) => {
  if (isCreated) {
    return (
      <FormattedMessage
        id="xpack.alertingV2.externalSources.flyout.credentialsTitle"
        defaultMessage="Connect your source"
      />
    );
  }
  if (isEditMode) {
    return (
      <FormattedMessage
        id="xpack.alertingV2.externalSources.flyout.editTitle"
        defaultMessage="Edit source"
      />
    );
  }
  return (
    <FormattedMessage
      id="xpack.alertingV2.externalSources.flyout.title"
      defaultMessage="Connect source"
    />
  );
};

interface ExternalSourceFlyoutProps {
  /** The external source to edit; omitted to connect a new one. */
  source?: ExternalSourceListItem;
  onClose: () => void;
  onDone: () => void;
}

/**
 * Connects a new external source and then shows its credentials, or edits the metadata of an
 * existing one.
 */
export const ExternalSourceFlyout = ({ source, onClose, onDone }: ExternalSourceFlyoutProps) => {
  const isEditMode = source !== undefined;
  const { mutateAsync: createExternalSource, isLoading: isCreating } = useCreateExternalSource();
  const { mutateAsync: updateExternalSource, isLoading: isUpdating } = useUpdateExternalSource();
  const { mutateAsync: rotateToken, isLoading: isGeneratingToken } = useRotateExternalSourceToken();
  const [created, setCreated] = useState<ExternalSourceResponse | undefined>();
  const [ingestToken, setIngestToken] = useState<string | undefined>();
  const [isConfirmingClose, setIsConfirmingClose] = useState(false);
  const isSaving = isCreating || isUpdating;
  const isBusy = isSaving || isGeneratingToken;

  const generateToken = useCallback(
    async (connectorId: string) => {
      const result = await rotateToken(connectorId).catch(() => undefined);
      if (result) {
        setIngestToken(result.ingestToken);
      }
    },
    [rotateToken]
  );

  const save = useCallback(
    async (values: ExternalSourceFormValues) => {
      if (!source) {
        const newSource = await createExternalSource(toCreatePayload(values)).catch(
          () => undefined
        );
        if (!newSource) {
          return;
        }
        setCreated(newSource);
        await generateToken(newSource.connector_id);
        return;
      }

      // Undefined when the only edits were whitespace that trimming removes.
      const data = toUpdatePayload(values, toFormState(source));
      if (!data) {
        onDone();
        return;
      }
      const updated = await updateExternalSource({ id: source.id, data }).catch(() => undefined);
      if (!updated) {
        return;
      }
      onDone();
    },
    [source, createExternalSource, updateExternalSource, generateToken, onDone]
  );

  const { methods, handleSubmit, isDirty, canSubmit } = useExternalSourceForm({
    initialValues: source,
    onSubmit: save,
  });

  const handleClose = () => {
    if (isBusy) {
      return;
    }
    if (created) {
      onDone();
      return;
    }
    if (isDirty) {
      setIsConfirmingClose(true);
      return;
    }
    onClose();
  };

  return (
    <>
      <EuiFlyout
        onClose={handleClose}
        aria-labelledby={FLYOUT_TITLE_ID}
        size="m"
        ownFocus
        outsideClickCloses={isBusy ? false : undefined}
        hideCloseButton={isBusy}
        data-test-subj="externalSourceFlyout"
      >
        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="m" id={FLYOUT_TITLE_ID}>
            <h2 data-test-subj="externalSourceFlyoutTitle">
              <FlyoutTitle isCreated={created !== undefined} isEditMode={isEditMode} />
            </h2>
          </EuiTitle>
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          {created ? (
            <ExternalSourceCredentials
              type={created.type}
              connectorId={created.connector_id}
              ingestToken={{
                value: ingestToken,
                isGenerating: isGeneratingToken,
                onGenerate: () => generateToken(created.connector_id),
              }}
            />
          ) : (
            <>
              <FormProvider {...methods}>
                <ExternalSourceForm isDisabled={isSaving} isEditMode={isEditMode} />
              </FormProvider>
              {source && (
                <>
                  <EuiHorizontalRule margin="l" />
                  <ExternalSourceCredentials type={source.type} connectorId={source.connectorId} />
                </>
              )}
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
                  isDisabled={isSaving}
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
                  isLoading={isSaving}
                  isDisabled={!canSubmit}
                  data-test-subj="externalSourceSubmitButton"
                >
                  {isEditMode ? (
                    <FormattedMessage
                      id="xpack.alertingV2.externalSources.flyout.save"
                      defaultMessage="Save"
                    />
                  ) : (
                    <FormattedMessage
                      id="xpack.alertingV2.externalSources.flyout.connect"
                      defaultMessage="Connect"
                    />
                  )}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
        </EuiFlyoutFooter>
      </EuiFlyout>
      {isConfirmingClose && (
        <ConfirmExternalSourceClose
          onCancel={() => setIsConfirmingClose(false)}
          onConfirm={onClose}
        />
      )}
    </>
  );
};
