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
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useCallback, useState } from 'react';
import { FormProvider } from 'react-hook-form';
import { useCreateExternalSource } from '../../hooks/use_create_external_source';
import type { ExternalSourceListItem } from '../../hooks/use_fetch_external_sources';
import { useGetExternalSourceWebhookUrl } from '../../hooks/use_get_external_source_webhook_url';
import { useUpdateExternalSource } from '../../hooks/use_update_external_source';
import { ConfirmExternalSourceClose } from './confirm_external_source_close';
import { ExternalSourceCredentials } from './external_source_credentials';
import { ExternalSourceForm } from './external_source_form';
import { toCreatePayload, toFormState, toUpdatePayload } from './form_utils';
import type { ExternalSourceFormValues } from './types';
import { useExternalSourceForm } from './use_external_source_form';

const FLYOUT_TITLE_ID = 'externalSourceFlyoutTitle';

interface ExternalSourceFlyoutProps {
  /** The external source to edit; omitted to connect a new one. */
  source?: ExternalSourceListItem;
  onClose: () => void;
  onDone: () => void;
}

/** Connects a new external source, or edits the metadata of an existing one. */
export const ExternalSourceFlyout = ({ source, onClose, onDone }: ExternalSourceFlyoutProps) => {
  const isEditMode = source !== undefined;
  const { mutateAsync: createExternalSource, isLoading: isCreating } = useCreateExternalSource();
  const { mutateAsync: updateExternalSource, isLoading: isUpdating } = useUpdateExternalSource();
  const getWebhookUrl = useGetExternalSourceWebhookUrl();
  const isSaving = isCreating || isUpdating;
  const [isConfirmingClose, setIsConfirmingClose] = useState(false);

  const save = useCallback(
    async (values: ExternalSourceFormValues) => {
      if (!source) {
        const created = await createExternalSource(toCreatePayload(values)).catch(() => undefined);
        if (!created) {
          return;
        }
        onDone();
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
    [source, createExternalSource, updateExternalSource, onDone]
  );

  const { methods, handleSubmit, isDirty, canSubmit } = useExternalSourceForm({
    initialValues: source,
    onSubmit: save,
  });

  const handleClose = () => {
    if (isSaving) {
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
        size="s"
        ownFocus
        outsideClickCloses={isSaving ? false : undefined}
        hideCloseButton={isSaving}
        data-test-subj="externalSourceFlyout"
      >
        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="m" id={FLYOUT_TITLE_ID}>
            <h2 data-test-subj="externalSourceFlyoutTitle">
              {isEditMode ? (
                <FormattedMessage
                  id="xpack.alertingV2.externalSources.flyout.editTitle"
                  defaultMessage="Edit source"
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
          <FormProvider {...methods}>
            <ExternalSourceForm isDisabled={isSaving} isEditMode={isEditMode} />
          </FormProvider>
          {source && (
            <>
              <EuiHorizontalRule margin="l" />
              <ExternalSourceCredentials webhookUrl={getWebhookUrl(source)} />
            </>
          )}
        </EuiFlyoutBody>
        <EuiFlyoutFooter>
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
