/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFieldPassword,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { i18n } from '@kbn/i18n';
import type { SecretMetadata } from '@kbn/secrets';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { getSecretsErrorMessage } from './api';
import { useCreateSecret, useUpdateSecret } from './hooks';
import {
  buildCreateSecretParams,
  buildUpdateSecretParams,
  getInitialSecretFormValues,
  getSecretDescriptionError,
  getSecretNameError,
  getSecretValueError,
} from './secret_form';
import type { SecretFormValues } from './secret_form';

interface SecretFlyoutProps {
  /** The secret to edit. Without it, the flyout creates a secret. */
  secret?: SecretMetadata;
  /** The names that are taken, to catch a duplicate before the request. */
  existingNames: readonly string[];
  onClose: () => void;
}

/** Creates a secret, or edits the value and the description of an existing one. */
export const SecretFlyout = ({ secret, existingNames, onClose }: SecretFlyoutProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'secretFlyoutTitle' });
  const isEditing = secret !== undefined;

  const createSecret = useCreateSecret();
  const updateSecret = useUpdateSecret();
  const saveSecret = isEditing ? updateSecret : createSecret;

  const {
    control,
    handleSubmit,
    watch,
    formState: { isDirty },
  } = useForm<SecretFormValues>({
    // A field shows its error once the user has left it, not while they are still typing.
    mode: 'onTouched',
    defaultValues: getInitialSecretFormValues(secret),
  });
  // A new secret can always be saved. An existing one needs a change.
  const canSave = !isEditing || isDirty;

  // The error of a failed save is about the values that were sent, not the ones being typed.
  const { reset: resetSaveError } = saveSecret;
  useEffect(() => {
    const { unsubscribe } = watch(() => resetSaveError());
    return unsubscribe;
  }, [watch, resetSaveError]);

  const save = (values: SecretFormValues) => {
    if (secret) {
      updateSecret.mutate(buildUpdateSecretParams({ values, secret }), { onSuccess: onClose });
    } else {
      createSecret.mutate(buildCreateSecretParams(values), { onSuccess: onClose });
    }
  };

  return (
    <EuiFlyout onClose={onClose} size="m" aria-labelledby={titleId} data-test-subj="secretFlyout">
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>
            {isEditing
              ? i18n.translate('xpack.secretsUi.flyout.editTitle', {
                  defaultMessage: 'Edit secret',
                })
              : i18n.translate('xpack.secretsUi.flyout.createTitle', {
                  defaultMessage: 'Create secret',
                })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiForm component="form" onSubmit={handleSubmit(save)}>
          <Controller
            name="name"
            control={control}
            rules={{ validate: (name) => getSecretNameError({ name, isEditing, existingNames }) }}
            render={({ field, fieldState: { error } }) => (
              <EuiFormRow
                label={i18n.translate('xpack.secretsUi.flyout.nameLabel', {
                  defaultMessage: 'Name',
                })}
                helpText={
                  isEditing
                    ? i18n.translate('xpack.secretsUi.flyout.nameImmutableHelp', {
                        defaultMessage:
                          'The name cannot change, because it is how the secret is used.',
                      })
                    : undefined
                }
                isInvalid={error !== undefined}
                error={error?.message}
                fullWidth
              >
                <EuiFieldText
                  name={field.name}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  disabled={isEditing}
                  isInvalid={error !== undefined}
                  fullWidth
                  data-test-subj="secretNameInput"
                />
              </EuiFormRow>
            )}
          />

          <Controller
            name="description"
            control={control}
            rules={{ validate: getSecretDescriptionError }}
            render={({ field, fieldState: { error } }) => (
              <EuiFormRow
                label={i18n.translate('xpack.secretsUi.flyout.descriptionLabel', {
                  defaultMessage: 'Description',
                })}
                labelAppend={
                  <EuiText size="xs" color="subdued">
                    {i18n.translate('xpack.secretsUi.flyout.optional', {
                      defaultMessage: 'Optional',
                    })}
                  </EuiText>
                }
                isInvalid={error !== undefined}
                error={error?.message}
                fullWidth
              >
                <EuiTextArea
                  name={field.name}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  rows={3}
                  isInvalid={error !== undefined}
                  fullWidth
                  data-test-subj="secretDescriptionInput"
                />
              </EuiFormRow>
            )}
          />

          <Controller
            name="value"
            control={control}
            rules={{ validate: (value) => getSecretValueError({ value, isEditing }) }}
            render={({ field, fieldState: { error } }) => (
              <EuiFormRow
                label={i18n.translate('xpack.secretsUi.flyout.valueLabel', {
                  defaultMessage: 'Value',
                })}
                helpText={
                  isEditing
                    ? i18n.translate('xpack.secretsUi.flyout.valueEditHelp', {
                        defaultMessage:
                          'The current value is never shown. Leave this empty to keep it, or enter a new one to replace it.',
                      })
                    : undefined
                }
                isInvalid={error !== undefined}
                error={error?.message}
                fullWidth
              >
                <EuiFieldPassword
                  name={field.name}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  type="dual"
                  autoComplete="new-password"
                  isInvalid={error !== undefined}
                  fullWidth
                  data-test-subj="secretValueInput"
                />
              </EuiFormRow>
            )}
          />

          {saveSecret.error ? (
            <>
              <EuiSpacer size="m" />
              <KbnDangerCallout
                announceOnMount
                title={i18n.translate('xpack.secretsUi.flyout.saveError', {
                  defaultMessage: 'The secret was not saved',
                })}
                data-test-subj="secretSaveError"
              >
                {getSecretsErrorMessage(saveSecret.error)}
              </KbnDangerCallout>
            </>
          ) : null}
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onClose} data-test-subj="secretCancelButton">
              {i18n.translate('xpack.secretsUi.flyout.cancel', { defaultMessage: 'Cancel' })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              onClick={handleSubmit(save)}
              isLoading={saveSecret.isLoading}
              isDisabled={!canSave}
              data-test-subj="secretSaveButton"
            >
              {isEditing
                ? i18n.translate('xpack.secretsUi.flyout.saveButton', {
                    defaultMessage: 'Save changes',
                  })
                : i18n.translate('xpack.secretsUi.flyout.createButton', {
                    defaultMessage: 'Create secret',
                  })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
