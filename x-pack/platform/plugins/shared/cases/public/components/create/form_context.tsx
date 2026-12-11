/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { schema } from './schema';

import type { CasesConfigurationUI } from '../../containers/types';
import type { CasePostRequest } from '../../../common/types/api';
import { useGetSupportedActionConnectors } from '../../containers/configure/use_get_supported_action_connectors';
import { getInitialCaseValue } from '../../../common/utils/get_initial_case_value';
import {
  createFormSerializer,
  createFormDeserializer,
  getInitialCreateCaseSettings,
} from './utils';
import type { CaseFormFieldsSchemaProps } from '../case_form_fields/schema';
import { type UseSubmitCaseValue } from './use_submit_case';
import { KibanaServices } from '../../common/lib/kibana';
import { useShowLegacyCustomFields } from '../../common/use_show_old_custom_fields';

export interface FormContextProps {
  children?: JSX.Element | JSX.Element[];
  initialValue?: Partial<Pick<CasePostRequest, 'title' | 'description' | 'assignees' | 'severity'>>;
  currentConfiguration: CasesConfigurationUI;
  selectedOwner: string;
  onSubmitCase: UseSubmitCaseValue['submitCase'];
}

export const FormContext: React.FC<FormContextProps> = ({
  children,
  initialValue,
  currentConfiguration,
  selectedOwner,
  onSubmitCase,
}) => {
  const { data: connectors = [] } = useGetSupportedActionConnectors();
  const isTemplatesV2Enabled = KibanaServices.getConfig()?.templates?.enabled ?? false;
  const { showLegacyCustomFields } = useShowLegacyCustomFields(
    currentConfiguration.customFields ?? []
  );
  const includeLegacyCustomFields = !isTemplatesV2Enabled || showLegacyCustomFields;

  const serializer = useCallback(
    (data: CaseFormFieldsSchemaProps) =>
      createFormSerializer(
        connectors,
        {
          ...currentConfiguration,
          owner: selectedOwner,
        },
        data,
        { includeLegacyCustomFields }
      ),
    [connectors, currentConfiguration, selectedOwner, includeLegacyCustomFields]
  );

  const { form } = useForm({
    defaultValue: {
      /**
       * This is needed to initiate the connector
       * with the one set in the configuration
       * when creating a case.
       */
      ...getInitialCaseValue({
        owner: selectedOwner,
        connector: currentConfiguration.connector,
        settings: getInitialCreateCaseSettings(selectedOwner, currentConfiguration),
      }),
      ...(initialValue
        ? Object.fromEntries(
            Object.entries(initialValue).filter(([, value]) => value !== undefined)
          )
        : {}),
    },
    options: { stripEmptyFields: false },
    schema,
    onSubmit: onSubmitCase,
    serializer,
    deserializer: createFormDeserializer,
  });

  return (
    <Form
      onKeyDown={(e: KeyboardEvent) => {
        // It avoids the focus scaping from the flyout when enter is pressed.
        // https://github.com/elastic/kibana/issues/111120
        if (e.key === 'Enter') {
          e.stopPropagation();
        }
      }}
      form={form}
    >
      {children}
    </Form>
  );
};

FormContext.displayName = 'FormContext';
