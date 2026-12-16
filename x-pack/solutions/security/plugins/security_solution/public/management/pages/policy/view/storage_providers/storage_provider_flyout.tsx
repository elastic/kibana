/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import {
  EuiAccordion,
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
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTextColor,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { isEqual } from 'lodash';
import type { ExportProviderFieldName } from '../../../../../../common/endpoint/service/response_actions/export_providers';
import {
  EXPORT_PROVIDER_TYPES,
  getExportProviderAccountKeyError,
  getExportProviderFieldErrors,
  getExportProviderKeyDestinationMismatch,
} from '../../../../../../common/endpoint/service/response_actions/export_providers';
import type {
  ExportProvider,
  ExportProviderCredentials,
  ExportProviderKeyStatusItem,
  ExportProviderType,
} from '../../../../../../common/endpoint/types';
import {
  ACCOUNT_KEY_DESTINATION_CHANGED_HELP_TEXT,
  ACCOUNT_KEY_CREDENTIAL_TYPE_LABEL,
  ACCOUNT_KEY_FIELD_HELP_TEXT,
  ACCOUNT_KEY_FIELD_LABEL,
  ACCOUNT_NAME_FIELD_LABEL,
  ADVANCED_SETTINGS_LABEL,
  CANCEL_BUTTON_LABEL,
  CONTAINER_FIELD_LABEL,
  CREATE_FLYOUT_TITLE,
  CREATE_SUBMIT_BUTTON_LABEL,
  CREDENTIAL_TYPE_FIELD_LABEL,
  CREDENTIALS_SECTION_TITLE,
  DESTINATION_CHANGED_WARNING,
  EDIT_FLYOUT_TITLE,
  EDIT_SUBMIT_BUTTON_LABEL,
  EXPORT_PROVIDER_TYPE_LABELS,
  getAccountKeyErrorMessage,
  getFieldErrorMessage,
  KEY_REVOCATION_NOTICE,
  KEY_UNUSABLE_REASON_MESSAGES,
  NAME_CHANGED_WARNING,
  NAME_FIELD_HELP_TEXT,
  NAME_FIELD_LABEL,
  REPLACE_KEY_BUTTON_LABEL,
  SAVE_ERROR_TITLE,
  SERVICE_URL_FIELD_HELP_TEXT,
  SERVICE_URL_FIELD_LABEL,
  SERVICE_URL_FIELD_PLACEHOLDER,
  STORED_KEY_HIDDEN_TEXT,
  KEY_SAVE_ERROR_TITLE,
  TYPE_FIELD_LABEL,
} from './translations';

/** Raw input values; validated as typed (no trimming) */
interface StorageProviderFormValues {
  type: ExportProviderType;
  id: string;
  account_name: string;
  container: string;
  /** `''` means "not set": the key is left out of the saved provider */
  service_url: string;
  /** Reference to the stored key, carried through unchanged; never a plaintext key */
  credentials?: ExportProviderCredentials;
}

/** The provider fields plus the plaintext key the admin entered, if any */
export interface StorageProviderSaveInput {
  provider: ExportProvider;
  /** Trimmed; present only when the admin entered a new key */
  accountKey?: string;
}

const TYPE_OPTIONS = EXPORT_PROVIDER_TYPES.map((type) => ({
  value: type,
  text: EXPORT_PROVIDER_TYPE_LABELS[type],
}));

const CREDENTIAL_TYPE_OPTIONS = [{ value: 'account_key', text: ACCOUNT_KEY_CREDENTIAL_TYPE_LABEL }];

const isExportProviderType = (value: string): value is ExportProviderType =>
  (EXPORT_PROVIDER_TYPES as readonly string[]).includes(value);

/**
 * The key is required on add, and on edit once the destination (account name, container or service
 * URL) changed (the server drops the old key reference); otherwise an empty value on edit means
 * "leave the stored key as is".
 */
const getAccountKeyValidationError = (
  isKeyRequired: boolean,
  trimmedAccountKey: string
): 'required' | 'invalid_format' | undefined => {
  if (!isKeyRequired && trimmedAccountKey === '') {
    return undefined;
  }
  return getExportProviderAccountKeyError(trimmedAccountKey);
};

const toFormValues = (provider?: ExportProvider): StorageProviderFormValues => ({
  type: provider?.type ?? EXPORT_PROVIDER_TYPES[0],
  id: provider?.id ?? '',
  account_name: provider?.account_name ?? '',
  container: provider?.container ?? '',
  service_url: provider?.service_url ?? '',
  credentials: provider?.credentials,
});

const toExportProvider = ({
  service_url: serviceUrl,
  credentials,
  ...values
}: StorageProviderFormValues): ExportProvider => ({
  ...values,
  // The server rejects `''`, so an empty field means "use the default"
  ...(serviceUrl !== '' ? { service_url: serviceUrl } : {}),
  // Left out entirely when absent, so it compares equal to a provider with no reference
  ...(credentials ? { credentials } : {}),
});

/** A field's help text, followed by `warning` (if any) on its own line in the warning colour */
const withWarning = (
  helpText: string | undefined,
  warning: string | undefined,
  warningTestSubj: string
): ReactNode => {
  if (!warning) {
    return helpText;
  }
  const warningLine = (
    <EuiTextColor key="warning" color="warning" data-test-subj={warningTestSubj}>
      {warning}
    </EuiTextColor>
  );
  return helpText ? [helpText, warningLine] : warningLine;
};

export interface StorageProviderFlyoutProps {
  /** The provider to edit; omitted when adding one. A different one resets the form to it. */
  provider?: ExportProvider;
  /** The `id`s of the policy's other providers, for the uniqueness check */
  otherIds: readonly string[];
  isSaving: boolean;
  /** Why the last save failed */
  errorMessage?: string;
  /** The server's message when the key save failed, after the provider's fields were saved */
  keyErrorMessage?: string;
  /**
   * True once only the key is left to save (the provider's fields are already saved); the fields
   * become read-only, the only possible save retries the key, and a new `provider` keeps the
   * entered key.
   */
  isKeyOnlyRetry?: boolean;
  /** Whether the edited provider's stored key can be used; undefined while unknown */
  keyStatus?: ExportProviderKeyStatusItem;
  onSave: (input: StorageProviderSaveInput) => void;
  onClose: () => void;
}

/**
 * Add or edit one storage provider. Renaming changes the `id` in place; the type can't be changed
 * once the provider exists. The storage account key is kept in local state only, trimmed before
 * validation, and never written into the provider object sent to the parent until Save.
 */
export const StorageProviderFlyout = memo<StorageProviderFlyoutProps>(
  ({
    provider,
    otherIds,
    isSaving,
    errorMessage,
    keyErrorMessage,
    isKeyOnlyRetry = false,
    keyStatus,
    onSave,
    onClose,
  }) => {
    const isEdit = provider !== undefined;
    const titleId = useGeneratedHtmlId();
    const advancedSettingsId = useGeneratedHtmlId();

    const [values, setValues] = useState<StorageProviderFormValues>(() => toFormValues(provider));
    // Field errors show once the user has left the field
    const [touched, setTouched] = useState<Partial<Record<ExportProviderFieldName, boolean>>>({});
    const [accountKeyInput, setAccountKeyInput] = useState('');
    const [isKeyTouched, setIsKeyTouched] = useState(false);
    // Revealed by the "Replace key" button when the provider already has a key reference
    const [isReplacingKey, setIsReplacingKey] = useState(false);

    const fieldsDisabled = isSaving || isKeyOnlyRetry;
    const hasKeyReference = isEdit && Boolean(provider?.credentials);
    const keyUnusableReason =
      hasKeyReference && keyStatus?.status === 'unusable' ? keyStatus.reason : undefined;
    // An unusable key has to be replaced, so the key input shows right away. Not when encryption
    // isn't available: the key route can't save one then either
    const isKeyReplaceRequired =
      keyUnusableReason !== undefined && keyUnusableReason !== 'encryption_unavailable';
    const updatedProvider = useMemo(() => toExportProvider(values), [values]);
    // The account, container and service URL are where exports to this name go. Changing one also
    // redirects exports that haven't reached a host yet (the warnings below) and makes the key
    // required: the key is bound to one destination, so the server drops the old reference
    const isAccountNameChanged =
      isEdit && !isKeyOnlyRetry && values.account_name !== provider.account_name;
    const isContainerChanged = isEdit && !isKeyOnlyRetry && values.container !== provider.container;
    const isServiceUrlChanged =
      isEdit && !isKeyOnlyRetry && values.service_url !== (provider.service_url ?? '');
    const isDestinationChanged =
      isEdit &&
      !isKeyOnlyRetry &&
      getExportProviderKeyDestinationMismatch(provider, updatedProvider) !== undefined;
    const showKeyInput =
      isKeyOnlyRetry ||
      !hasKeyReference ||
      isReplacingKey ||
      isDestinationChanged ||
      isKeyReplaceRequired;
    const trimmedAccountKey = accountKeyInput.trim();
    const hasKeyEntered = showKeyInput && trimmedAccountKey !== '';

    // The provider changed elsewhere (or its fields were just saved): its latest version replaces
    // the user's edits, in this render (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes)
    const [formProvider, setFormProvider] = useState(provider);
    if (provider !== formProvider) {
      setFormProvider(provider);
      setValues(toFormValues(provider));
      setTouched({});
      // In a key-only retry the new provider is the one whose fields were just saved, and the
      // entered key is the one still to save
      if (!isKeyOnlyRetry) {
        setAccountKeyInput('');
        setIsKeyTouched(false);
        setIsReplacingKey(false);
      }
    }

    const fieldErrors = useMemo(
      () => getExportProviderFieldErrors(updatedProvider, otherIds),
      [otherIds, updatedProvider]
    );
    const keyError = showKeyInput
      ? getAccountKeyValidationError(!isEdit || isDestinationChanged, trimmedAccountKey)
      : undefined;
    const isValid = Object.keys(fieldErrors).length === 0 && !keyError;
    // Fields are read-only during a key-only retry, so they can never account for a change there
    const isFieldsChanged = isKeyOnlyRetry ? false : !isEdit || !isEqual(updatedProvider, provider);
    const isChanged = isFieldsChanged || hasKeyEntered;
    const canSave = isValid && isChanged && !isSaving;
    const isRenamed = isEdit && !isKeyOnlyRetry && values.id !== provider.id;

    const getVisibleError = (field: ExportProviderFieldName): string | undefined => {
      const error = fieldErrors[field];
      return touched[field] && error ? getFieldErrorMessage(field, error) : undefined;
    };
    const visibleKeyError =
      isKeyTouched && keyError ? getAccountKeyErrorMessage(keyError) : undefined;

    const handleTextChange = useCallback(
      (field: Exclude<ExportProviderFieldName, 'type'>) =>
        ({ target: { value } }: ChangeEvent<HTMLInputElement>) => {
          setValues((prev) => ({ ...prev, [field]: value }));
        },
      []
    );

    const handleTypeChange = useCallback(
      ({ target: { value } }: ChangeEvent<HTMLSelectElement>) => {
        if (isExportProviderType(value)) {
          setValues((prev) => ({ ...prev, type: value }));
        }
      },
      []
    );

    const handleBlur = useCallback(
      (field: ExportProviderFieldName) => () => {
        setTouched((prev) => ({ ...prev, [field]: true }));
      },
      []
    );

    const handleAccountKeyChange = useCallback(
      ({ target: { value } }: ChangeEvent<HTMLInputElement>) => {
        setAccountKeyInput(value);
      },
      []
    );

    const handleKeyBlur = useCallback(() => {
      setIsKeyTouched(true);
    }, []);

    const handleReplaceKey = useCallback(() => {
      setIsReplacingKey(true);
    }, []);

    const handleCancelReplaceKey = useCallback(() => {
      setIsReplacingKey(false);
      setAccountKeyInput('');
      setIsKeyTouched(false);
    }, []);

    const handleSave = useCallback(() => {
      if (canSave) {
        onSave({
          provider: updatedProvider,
          ...(hasKeyEntered ? { accountKey: trimmedAccountKey } : {}),
        });
      }
    }, [canSave, hasKeyEntered, onSave, trimmedAccountKey, updatedProvider]);

    const handleClose = useCallback(() => {
      if (!isSaving) {
        onClose();
      }
    }, [isSaving, onClose]);

    const typeError = getVisibleError('type');
    const nameError = getVisibleError('id');
    const accountNameError = getVisibleError('account_name');
    const containerError = getVisibleError('container');
    const serviceUrlError = getVisibleError('service_url');

    return (
      <EuiFlyout
        session="never"
        size="m"
        onClose={handleClose}
        aria-labelledby={titleId}
        data-test-subj="storageProviderFlyout"
      >
        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="m">
            <h2 id={titleId}>{isEdit ? EDIT_FLYOUT_TITLE : CREATE_FLYOUT_TITLE}</h2>
          </EuiTitle>
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          {errorMessage && (
            <>
              <KbnDangerCallout
                announceOnMount
                size="s"
                title={SAVE_ERROR_TITLE}
                text={errorMessage}
                data-test-subj="storageProviderFlyout-saveError"
              />
              <EuiSpacer size="m" />
            </>
          )}
          {keyErrorMessage && (
            <>
              <KbnDangerCallout
                announceOnMount
                size="s"
                title={KEY_SAVE_ERROR_TITLE}
                text={keyErrorMessage}
                data-test-subj="storageProviderFlyout-keySaveError"
              />
              <EuiSpacer size="m" />
            </>
          )}
          <EuiForm>
            <EuiFormRow
              label={TYPE_FIELD_LABEL}
              isInvalid={Boolean(typeError)}
              error={typeError}
              fullWidth
            >
              <EuiSelect
                options={TYPE_OPTIONS}
                value={values.type}
                onChange={handleTypeChange}
                onBlur={handleBlur('type')}
                disabled={isEdit || fieldsDisabled}
                isInvalid={Boolean(typeError)}
                fullWidth
                data-test-subj="storageProviderFlyout-typeSelect"
              />
            </EuiFormRow>
            <EuiFormRow
              label={NAME_FIELD_LABEL}
              helpText={withWarning(
                NAME_FIELD_HELP_TEXT,
                isRenamed ? NAME_CHANGED_WARNING : undefined,
                'storageProviderFlyout-nameChangedWarning'
              )}
              isInvalid={Boolean(nameError)}
              error={nameError}
              fullWidth
            >
              <EuiFieldText
                value={values.id}
                onChange={handleTextChange('id')}
                onBlur={handleBlur('id')}
                disabled={fieldsDisabled}
                isInvalid={Boolean(nameError)}
                fullWidth
                data-test-subj="storageProviderFlyout-nameInput"
              />
            </EuiFormRow>
            <EuiFormRow
              data-test-subj="storageProviderFlyout-accountNameRow"
              label={ACCOUNT_NAME_FIELD_LABEL}
              helpText={withWarning(
                undefined,
                isAccountNameChanged ? DESTINATION_CHANGED_WARNING : undefined,
                'storageProviderFlyout-destinationChangedWarning'
              )}
              isInvalid={Boolean(accountNameError)}
              error={accountNameError}
              fullWidth
            >
              <EuiFieldText
                value={values.account_name}
                onChange={handleTextChange('account_name')}
                onBlur={handleBlur('account_name')}
                disabled={fieldsDisabled}
                isInvalid={Boolean(accountNameError)}
                fullWidth
                data-test-subj="storageProviderFlyout-accountNameInput"
              />
            </EuiFormRow>
            <EuiFormRow
              data-test-subj="storageProviderFlyout-containerRow"
              label={CONTAINER_FIELD_LABEL}
              helpText={withWarning(
                undefined,
                isContainerChanged ? DESTINATION_CHANGED_WARNING : undefined,
                'storageProviderFlyout-destinationChangedWarning'
              )}
              isInvalid={Boolean(containerError)}
              error={containerError}
              fullWidth
            >
              <EuiFieldText
                value={values.container}
                onChange={handleTextChange('container')}
                onBlur={handleBlur('container')}
                disabled={fieldsDisabled}
                isInvalid={Boolean(containerError)}
                fullWidth
                data-test-subj="storageProviderFlyout-containerInput"
              />
            </EuiFormRow>
            <EuiSpacer size="m" />
            <EuiTitle size="xs">
              <h3>{CREDENTIALS_SECTION_TITLE}</h3>
            </EuiTitle>
            <EuiSpacer size="s" />
            <EuiFormRow label={CREDENTIAL_TYPE_FIELD_LABEL} fullWidth>
              <EuiSelect
                options={CREDENTIAL_TYPE_OPTIONS}
                value="account_key"
                disabled
                fullWidth
                data-test-subj="storageProviderFlyout-credentialTypeSelect"
              />
            </EuiFormRow>
            {keyUnusableReason && (
              <>
                <KbnWarningCallout
                  size="s"
                  title={KEY_UNUSABLE_REASON_MESSAGES[keyUnusableReason]}
                  data-test-subj="storageProviderFlyout-keyUnusable"
                />
                <EuiSpacer size="s" />
              </>
            )}
            {showKeyInput ? (
              <EuiFormRow
                label={ACCOUNT_KEY_FIELD_LABEL}
                helpText={
                  isDestinationChanged
                    ? ACCOUNT_KEY_DESTINATION_CHANGED_HELP_TEXT
                    : ACCOUNT_KEY_FIELD_HELP_TEXT
                }
                isInvalid={Boolean(visibleKeyError)}
                error={visibleKeyError}
                fullWidth
              >
                <EuiFieldPassword
                  value={accountKeyInput}
                  onChange={handleAccountKeyChange}
                  onBlur={handleKeyBlur}
                  disabled={isSaving}
                  isInvalid={Boolean(visibleKeyError)}
                  fullWidth
                  autoComplete="new-password"
                  data-test-subj="storageProviderFlyout-accountKeyInput"
                />
              </EuiFormRow>
            ) : (
              <EuiFormRow fullWidth>
                <div>
                  <EuiText size="s" data-test-subj="storageProviderFlyout-storedKey">
                    <p>{STORED_KEY_HIDDEN_TEXT}</p>
                  </EuiText>
                  <EuiSpacer size="xs" />
                  <EuiButtonEmpty
                    size="xs"
                    flush="left"
                    onClick={handleReplaceKey}
                    disabled={isSaving}
                    data-test-subj="storageProviderFlyout-replaceKeyButton"
                  >
                    {REPLACE_KEY_BUTTON_LABEL}
                  </EuiButtonEmpty>
                  <EuiSpacer size="xs" />
                  <EuiText size="xs" color="subdued">
                    <p>{KEY_REVOCATION_NOTICE}</p>
                  </EuiText>
                </div>
              </EuiFormRow>
            )}
            {isReplacingKey && !isKeyOnlyRetry && (
              <>
                <EuiText size="xs" color="subdued">
                  <p>{KEY_REVOCATION_NOTICE}</p>
                </EuiText>
                <EuiButtonEmpty
                  size="xs"
                  flush="left"
                  onClick={handleCancelReplaceKey}
                  disabled={isSaving}
                  data-test-subj="storageProviderFlyout-cancelReplaceKeyButton"
                >
                  {CANCEL_BUTTON_LABEL}
                </EuiButtonEmpty>
              </>
            )}
            <EuiSpacer size="m" />
            <EuiAccordion
              id={advancedSettingsId}
              buttonContent={ADVANCED_SETTINGS_LABEL}
              buttonProps={{ 'data-test-subj': 'storageProviderFlyout-advancedSettingsToggle' }}
              initialIsOpen={values.service_url !== ''}
              // Keep an invalid URL visible: Save stays disabled until it's fixed
              forceState={serviceUrlError ? 'open' : undefined}
              data-test-subj="storageProviderFlyout-advancedSettings"
            >
              <EuiSpacer size="s" />
              <EuiFormRow
                data-test-subj="storageProviderFlyout-serviceUrlRow"
                label={SERVICE_URL_FIELD_LABEL}
                helpText={withWarning(
                  SERVICE_URL_FIELD_HELP_TEXT,
                  isServiceUrlChanged ? DESTINATION_CHANGED_WARNING : undefined,
                  'storageProviderFlyout-destinationChangedWarning'
                )}
                isInvalid={Boolean(serviceUrlError)}
                error={serviceUrlError}
                fullWidth
              >
                <EuiFieldText
                  value={values.service_url}
                  placeholder={SERVICE_URL_FIELD_PLACEHOLDER}
                  onChange={handleTextChange('service_url')}
                  onBlur={handleBlur('service_url')}
                  disabled={fieldsDisabled}
                  isInvalid={Boolean(serviceUrlError)}
                  fullWidth
                  data-test-subj="storageProviderFlyout-serviceUrlInput"
                />
              </EuiFormRow>
            </EuiAccordion>
          </EuiForm>
        </EuiFlyoutBody>
        <EuiFlyoutFooter>
          <EuiFlexGroup justifyContent="spaceBetween">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                onClick={handleClose}
                disabled={isSaving}
                data-test-subj="storageProviderFlyout-cancelButton"
              >
                {CANCEL_BUTTON_LABEL}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                onClick={handleSave}
                disabled={!canSave}
                isLoading={isSaving}
                data-test-subj="storageProviderFlyout-saveButton"
              >
                {isEdit ? EDIT_SUBMIT_BUTTON_LABEL : CREATE_SUBMIT_BUTTON_LABEL}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlyoutFooter>
      </EuiFlyout>
    );
  }
);

StorageProviderFlyout.displayName = 'StorageProviderFlyout';
