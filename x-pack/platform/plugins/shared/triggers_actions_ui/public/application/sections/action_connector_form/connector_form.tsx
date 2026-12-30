/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { useCallback, useEffect, useState } from 'react';

import type { FormHook } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import {
  Form,
  useForm,
  useFormData,
  useFormIsModified,
} from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { EuiSpacer } from '@elastic/eui';
import type { ConnectorFormHiddenSection, ConnectorFormSchema } from '@kbn/alerts-ui-shared';
import { connectorTypePublishesKeys } from '@kbn/connector-specs';
import type { ActionTypeModel, ConnectorValidationFunc } from '../../../types';
import { ConnectorFormFields } from './connector_form_fields';
import { ConnectorPublicKeys } from './connector_public_keys';
import { EncryptedFieldsCallout } from './encrypted_fields_callout';

export interface ConnectorFormState {
  isValid: boolean | undefined;
  isSubmitted: boolean;
  isSubmitting: boolean;
  /** Live value of the Run actions switch. Undefined when the form has no such switch. */
  isOutboundActionsEnabled?: boolean;
  submit: FormHook<ConnectorFormSchema>['submit'];
  preSubmitValidator: ConnectorValidationFunc | null;
}

export type ResetForm = (
  options?:
    | {
        resetValues?: boolean | undefined;
        defaultValue?:
          | Partial<ConnectorFormSchema<Record<string, unknown>, Record<string, unknown>>>
          | undefined;
      }
    | undefined
) => void;

interface Props {
  actionTypeModel: ActionTypeModel | null;
  connector: ConnectorFormSchema & { isMissingSecrets: boolean };
  isEdit: boolean;
  /** Handler to receive state changes updates */
  onChange?: (state: ConnectorFormState) => void;
  /** Handler to receive update on the form "isModified" state */
  onFormModifiedChange?: (isModified: boolean) => void;
  setResetForm?: (value: ResetForm) => void;
  /** Optional content rendered under Connector settings (e.g. inbound webhook URL). */
  settingsContent?: ReactNode;
  /** Optional action rendered at the end of the Connector settings title row. */
  settingsTitleAction?: ReactNode;
  /** Sections of the connector fields to hide. */
  hiddenSections?: ConnectorFormHiddenSection[];
  /** The add modal creates and closes, so it cannot reveal a one-time ingest token. */
  showInboundEvents?: boolean;
}

const ConnectorFormComponent: React.FC<Props> = ({
  actionTypeModel,
  connector,
  isEdit,
  onChange,
  onFormModifiedChange,
  setResetForm,
  settingsContent,
  settingsTitleAction,
  hiddenSections,
  showInboundEvents = true,
}) => {
  const { form } = useForm({
    defaultValue: connector,
    serializer: actionTypeModel?.connectorForm?.serializer,
    deserializer: actionTypeModel?.connectorForm?.deserializer,
  });

  const { submit, isValid: isFormValid, isSubmitted, isSubmitting, reset } = form;
  const [preSubmitValidator, setPreSubmitValidator] = useState<ConnectorValidationFunc | null>(
    null
  );

  const registerPreSubmitValidator = useCallback((validator: ConnectorValidationFunc) => {
    setPreSubmitValidator(() => validator);
  }, []);

  const isFormModified = useFormIsModified({
    form,
    discard: ['__internal__', '__internal__.headers__array__'],
  });

  const [{ isOutboundActionsEnabled }] = useFormData({
    form,
    watch: ['isOutboundActionsEnabled'],
  });

  useEffect(() => {
    if (onChange) {
      onChange({
        isValid: isFormValid,
        isSubmitted,
        isSubmitting,
        isOutboundActionsEnabled:
          typeof isOutboundActionsEnabled === 'boolean' ? isOutboundActionsEnabled : undefined,
        submit,
        preSubmitValidator,
      });
    }
  }, [
    onChange,
    isFormValid,
    isSubmitted,
    isSubmitting,
    isOutboundActionsEnabled,
    submit,
    preSubmitValidator,
  ]);

  useEffect(() => {
    if (onFormModifiedChange) {
      onFormModifiedChange(isFormModified);
    }
  }, [isFormModified, onFormModifiedChange]);

  useEffect(() => {
    if (setResetForm) {
      setResetForm(reset);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reset]);

  return (
    <Form form={form}>
      <ConnectorFormFields
        actionTypeModel={actionTypeModel}
        isEdit={isEdit}
        registerPreSubmitValidator={registerPreSubmitValidator}
        authMode={connector.authMode}
        settingsTitleAction={settingsTitleAction}
        hiddenSections={hiddenSections}
        settingsContent={
          connectorTypePublishesKeys(connector.actionTypeId) ? (
            <>
              {settingsContent}
              <ConnectorPublicKeys
                connectorTypeId={connector.actionTypeId}
                connectorId={connector.id}
              />
            </>
          ) : (
            settingsContent
          )
        }
        showInboundEvents={showInboundEvents}
        savedIsInboundEventsEnabled={connector.isInboundEventsEnabled === true}
        savedIsOutboundActionsEnabled={connector.isOutboundActionsEnabled !== false}
      />
      <EuiSpacer size="m" />
      <EncryptedFieldsCallout isEdit={isEdit} isMissingSecrets={connector.isMissingSecrets} />
    </Form>
  );
};

export const ConnectorForm = React.memo(ConnectorFormComponent);
