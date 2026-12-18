/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiSuperSelect,
  EuiText,
  EuiTextArea,
  EuiTitle,
} from '@elastic/eui';
import { KbnDangerCallout, KbnSuccessCallout } from '@kbn/ui-callout';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useController, useForm } from 'react-hook-form';

import type { DataSource, DataSourceWithSecrets } from '../../common/datasource_types';
import {
  ALL_DATA_SOURCE_TYPES,
  DATA_SOURCE_TYPES_TO_ICONS,
  validateIndexNameRules,
} from '../../common';
import type { DataSourceType } from '../../common/datasource_types';
import { getFlyoutSaveErrorMessage } from '../get_flyout_save_error_message';
import { createDataSourceFlyoutStrings } from './create_data_source_flyout_i18n';
import {
  applyAuthenticationModeToDataSource,
  getDefaultAuthenticationMode,
  type CreateDataSourceAuthenticationMode,
} from './create_data_source_flyout_authentication';
import { CreateDataSourceFlyoutAuthenticationFields } from './create_data_source_flyout_authentication_fields';
import { CreateDataSourceFlyoutAuthenticationSelect } from './create_data_source_flyout_authentication_select';
import { CreateDataSourceFlyoutTypeSettingsBlock } from './create_data_source_flyout_type_settings';
import { FlyoutErrorBanner } from './flyout_error_banner';
import {
  authenticationModeFromDataSource,
  dataSourceToFlyoutFormValues,
  emptyDataSourceFlyoutFormValues,
} from './data_source_flyout_initial_values';
import { getDataSourceTypeVerbose } from '../get_data_source_type_label';
import type { CreateDataSourceFlyoutFormValues } from './types';
import type { DataFederationKibanaServices } from '../types';
import { UI_COUNTER_EVENTS } from '../ui_counters';

export interface CreateDataSourceFlyoutProps {
  /** When set, the flyout opens in edit mode for this data source. */
  initialDataSource?: DataSource;
  /** Existing names to prevent duplicates (create mode only). */
  existingDataSourceNames?: readonly string[];
  onClose: (result?: { savedChanges?: boolean }) => void;
  /**
   * Persist a data source (create or update). Resolve `null` on success, or an error message to show in the flyout.
   */
  onSave: (data: DataSourceWithSecrets) => Promise<string | null>;
}

export const CreateDataSourceFlyout: FunctionComponent<CreateDataSourceFlyoutProps> = ({
  initialDataSource,
  existingDataSourceNames = [],
  onClose,
  onSave,
}) => {
  const {
    services: { cloudInfo, featureFlags, docLinks, reportUiCounter },
  } = useKibana<DataFederationKibanaServices>();

  const dataFederationLinks = docLinks.links.dataFederation;

  const enableFederatedIdentity = Boolean(cloudInfo?.jwtIssuer);
  const enableGoogleCloudStorageDataSourceType =
    featureFlags?.enableGoogleCloudStorageDataSourceType;
  const enableAzureDataSourceType = featureFlags?.enableAzureDataSourceType;
  const isEditMode = initialDataSource !== undefined;

  useEffect(() => {
    if (!isEditMode) {
      reportUiCounter?.(UI_COUNTER_EVENTS.datasourceCreateFormOpened);
    }
  }, [isEditMode, reportUiCounter]);

  const formDefaultValues = useMemo(
    (): CreateDataSourceFlyoutFormValues =>
      initialDataSource
        ? dataSourceToFlyoutFormValues(initialDataSource)
        : emptyDataSourceFlyoutFormValues(),
    [initialDataSource]
  );

  const {
    handleSubmit,
    control,
    reset,
    trigger,
    formState: { errors },
  } = useForm<CreateDataSourceFlyoutFormValues>({
    defaultValues: formDefaultValues,
  });

  const [saveError, setSaveError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  const [connectionTestResult, setConnectionTestResult] = useState<'success' | 'error'>();
  const [testValidationFailed, setTestValidationFailed] = useState(false);

  const [dataSourceType, setDataSourceType] = useState<DataSourceType>(
    initialDataSource?.type ?? 's3'
  );

  const { field: nameField } = useController({
    name: 'name',
    control,
    rules: {
      validate: (value: string) => {
        const trimmed = value.trim();
        if (!trimmed) {
          return createDataSourceFlyoutStrings.nameRequired();
        }

        if (isEditMode) {
          return true;
        }

        const nameValidation = validateIndexNameRules(trimmed);
        if (nameValidation) {
          return nameValidation.message;
        }

        const normalized = trimmed.toLowerCase();
        const isDuplicate = existingDataSourceNames.some(
          (n) => n.trim().toLowerCase() === normalized
        );
        return isDuplicate ? createDataSourceFlyoutStrings.nameAlreadyExists() : true;
      },
    },
  });
  const { field: descriptionField } = useController({
    name: 'description',
    control,
  });

  const enabledDataSourceTypes = useMemo<readonly DataSourceType[]>(() => {
    const typesToExclude = new Set<DataSourceType>();
    if (!enableGoogleCloudStorageDataSourceType) {
      typesToExclude.add('gcs');
    }
    if (!enableAzureDataSourceType) {
      typesToExclude.add('azure');
    }

    const filtered = ALL_DATA_SOURCE_TYPES.filter((t) => !typesToExclude.has(t));
    return filtered;
  }, [enableAzureDataSourceType, enableGoogleCloudStorageDataSourceType]);

  const dataSourceTypeOptions = useMemo(() => {
    return enabledDataSourceTypes
      .map((value) => ({ value, label: getDataSourceTypeVerbose(value) }))
      .sort((a, b) => a.label.localeCompare(b.label))
      .map(({ value, label }) => {
        const iconType = DATA_SOURCE_TYPES_TO_ICONS[value];
        const display = iconType ? (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiIcon type={iconType} size="m" aria-hidden={true} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{label}</EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          label
        );

        return {
          value,
          inputDisplay: display,
          dropdownDisplay: display,
        };
      });
  }, [enabledDataSourceTypes]);

  const [authenticationMode, setAuthenticationMode] = useState<CreateDataSourceAuthenticationMode>(
    () =>
      initialDataSource
        ? authenticationModeFromDataSource(initialDataSource)
        : getDefaultAuthenticationMode(dataSourceType, {
            enableFederatedIdentity,
          })
  );

  // runs when data source type changes
  useEffect(() => {
    if (!initialDataSource) {
      return;
    }
    reset(dataSourceToFlyoutFormValues(initialDataSource));
    setAuthenticationMode(authenticationModeFromDataSource(initialDataSource));
  }, [initialDataSource, dataSourceType, reset]);

  // when data source type changes, set the authentication mode to the default
  // could likely be merged with above
  useEffect(() => {
    if (!isEditMode) {
      setAuthenticationMode(
        getDefaultAuthenticationMode(dataSourceType, {
          enableFederatedIdentity,
        })
      );
    }
  }, [dataSourceType, isEditMode, enableFederatedIdentity]);

  const handleSave = (data: CreateDataSourceFlyoutFormValues) =>
    onSave(
      applyAuthenticationModeToDataSource(
        { ...data, type: dataSourceType } as DataSourceWithSecrets,
        authenticationMode
      )
    );

  // Prototype: the result is random until Elasticsearch can test a connection.
  const onTestConnection = async () => {
    // Clear any previous result so a stale callout never outlives a new attempt.
    setConnectionTestResult(undefined);
    setTestValidationFailed(false);

    // Validates the registered fields, which are the ones the submit path requires for the
    // selected type and authentication mode. Description has no rules, so it is not required.
    const isValid = await trigger(undefined, { shouldFocus: true });
    if (!isValid) {
      setTestValidationFailed(true);
      return;
    }

    setConnectionTestResult(Math.random() < 0.5 ? 'success' : 'error');
  };

  const onSubmit = async (data: CreateDataSourceFlyoutFormValues) => {
    setSaveError(undefined);
    setIsSaving(true);
    try {
      const message = await handleSave(data);
      if (message) {
        setSaveError(message);
      }
    } catch (error) {
      setSaveError(getFlyoutSaveErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const onFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    // The EuiCodeBlock info buttons submit the form and make the flyout jump,
    // ignore any submit that is not from the real submit button.
    const { nativeEvent } = event;
    const submitter =
      typeof SubmitEvent !== 'undefined' && nativeEvent instanceof SubmitEvent
        ? nativeEvent.submitter
        : null;
    if (submitter && submitter.getAttribute('type') !== 'submit') {
      event.preventDefault();
      return;
    }
    return handleSubmit(onSubmit)(event);
  };

  const flyoutTitle = isEditMode
    ? createDataSourceFlyoutStrings.editTitle()
    : createDataSourceFlyoutStrings.createTitle();

  return (
    <EuiFlyout
      ownFocus
      onClose={() => onClose()}
      aria-labelledby="createDataSourceFlyoutTitle"
      size="m"
      data-test-subj={isEditMode ? 'editDataSourceFlyout' : 'createDataSourceFlyout'}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id="createDataSourceFlyoutTitle">{flyoutTitle}</h2>
        </EuiTitle>
        {!isEditMode && (
          <>
            <EuiSpacer size="s" />
            <EuiText size="s" color="subdued">
              <p>
                {createDataSourceFlyoutStrings.createDescription()}{' '}
                <EuiLink href={dataFederationLinks.dataSources} target="_blank">
                  {createDataSourceFlyoutStrings.learnMore()}
                </EuiLink>
              </p>
            </EuiText>
          </>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiForm component="form" id="createDataSourceForm" onSubmit={onFormSubmit}>
          <EuiFormRow label={createDataSourceFlyoutStrings.typeLabel()} fullWidth>
            <EuiSuperSelect
              options={dataSourceTypeOptions}
              data-test-subj="createDataSourceFlyoutType"
              fullWidth
              aria-label={createDataSourceFlyoutStrings.typeAriaLabel()}
              valueOfSelected={dataSourceType}
              onChange={(value) => setDataSourceType(value as DataSourceType)}
              disabled={isEditMode}
            />
          </EuiFormRow>
          <EuiFormRow
            label={createDataSourceFlyoutStrings.nameLabel()}
            helpText={createDataSourceFlyoutStrings.nameDescription()}
            isInvalid={Boolean(errors.name)}
            error={errors.name?.message}
            fullWidth
          >
            <EuiFieldText
              isInvalid={Boolean(errors.name)}
              data-test-subj="createDataSourceFlyoutName"
              autoFocus={!isEditMode}
              fullWidth
              value={nameField.value}
              onChange={(e) => nameField.onChange(e.target.value)}
              name={nameField.name}
              inputRef={nameField.ref}
              readOnly={isEditMode}
            />
          </EuiFormRow>
          <EuiFormRow
            label={createDataSourceFlyoutStrings.descriptionLabel()}
            helpText={createDataSourceFlyoutStrings.descriptionDescription()}
            fullWidth
          >
            <EuiTextArea
              data-test-subj="createDataSourceFlyoutDescription"
              fullWidth
              rows={1}
              value={descriptionField.value}
              onChange={(e) => descriptionField.onChange(e.target.value)}
              name={descriptionField.name}
              inputRef={descriptionField.ref}
            />
          </EuiFormRow>
          {dataSourceType !== 's3' && (
            <CreateDataSourceFlyoutTypeSettingsBlock
              control={control}
              dataSourceType={dataSourceType}
            />
          )}
          <EuiHorizontalRule margin="m" />
          <CreateDataSourceFlyoutAuthenticationSelect
            authenticationMode={authenticationMode}
            dataSourceType={dataSourceType}
            enableFederatedIdentity={enableFederatedIdentity}
            onAuthenticationModeChange={setAuthenticationMode}
          />
          <CreateDataSourceFlyoutAuthenticationFields
            authenticationMode={authenticationMode}
            control={control}
            cloudInfo={cloudInfo}
            dataSourceType={dataSourceType}
            requireS3Credentials={!isEditMode}
            requireS3FederatedIdentity={!isEditMode}
            requireGcsCredentials={!isEditMode}
            requireGcsFederatedIdentity={!isEditMode}
            requireAzureCredentials={!isEditMode}
          />
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter data-test-subj="createDataSourceFlyoutFooter">
        {saveError ? (
          <FlyoutErrorBanner
            title={
              isEditMode
                ? createDataSourceFlyoutStrings.saveErrorTitle()
                : createDataSourceFlyoutStrings.connectErrorTitle()
            }
            message={saveError}
            data-test-subj="createDataSourceFlyoutSaveError"
          />
        ) : null}
        {testValidationFailed ? (
          <>
            <KbnDangerCallout
              title={createDataSourceFlyoutStrings.testConnectionValidationTitle()}
              data-test-subj="createDataSourceFlyoutTestConnectionCallout-validation"
            />
            <EuiSpacer size="m" />
          </>
        ) : null}
        {connectionTestResult === 'success' ? (
          <>
            <KbnSuccessCallout
              title={createDataSourceFlyoutStrings.testConnectionSuccessTitle()}
              text={<p>{createDataSourceFlyoutStrings.testConnectionSuccessMessage()}</p>}
              data-test-subj="createDataSourceFlyoutTestConnectionCallout-success"
            />
            <EuiSpacer size="m" />
          </>
        ) : null}
        {connectionTestResult === 'error' ? (
          <>
            <KbnDangerCallout
              title={createDataSourceFlyoutStrings.testConnectionErrorTitle()}
              text={<p>{createDataSourceFlyoutStrings.testConnectionErrorMessage()}</p>}
              data-test-subj="createDataSourceFlyoutTestConnectionCallout-error"
            />
            <EuiSpacer size="m" />
          </>
        ) : null}
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="createDataSourceFlyoutCancel"
              data-telemetry-id="dataFederation-dataSourceForm-cancelButton"
              onClick={() => onClose()}
            >
              {createDataSourceFlyoutStrings.cancelButton()}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButton
                  type="button"
                  data-test-subj="createDataSourceFlyoutTestConnection"
                  onClick={onTestConnection}
                  disabled={isSaving}
                >
                  {createDataSourceFlyoutStrings.testConnectionButton()}
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  fill
                  type="submit"
                  form="createDataSourceForm"
                  data-test-subj="createDataSourceFlyoutSubmit"
                  data-telemetry-id="dataFederation-dataSourceForm-saveButton"
                  isLoading={isSaving}
                  disabled={isSaving}
                >
                  {isEditMode
                    ? createDataSourceFlyoutStrings.saveButton()
                    : createDataSourceFlyoutStrings.connectButton()}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
