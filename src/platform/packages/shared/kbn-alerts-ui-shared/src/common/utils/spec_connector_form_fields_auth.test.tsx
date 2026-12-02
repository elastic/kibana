/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { docLinksServiceMock } from '@kbn/core/public/mocks';
import { connectorsSpecs, type ConnectorSpec } from '@kbn/connector-specs';
import { serializeConnectorSpec } from '@kbn/connector-specs/src/lib/serialize_connector_spec';
import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import type { ActionConnectorFieldsProps } from '../types/action_types';
import type { ConnectorSpecResponse } from './action_type_model_utils';
import { transformSpecToActionTypeModel } from './action_type_model_utils';

const docLinks = docLinksServiceMock.createStartContract();

const buildSpecResponse = (connectorSpec: ConnectorSpec): ConnectorSpecResponse => ({
  metadata: {
    id: connectorSpec.metadata.id,
    displayName: connectorSpec.metadata.displayName,
    description: connectorSpec.metadata.description,
    minimumLicense: connectorSpec.metadata.minimumLicense,
    supportedFeatureIds: connectorSpec.metadata.supportedFeatureIds,
  },
  schema: serializeConnectorSpec(connectorSpec).schema as Record<string, unknown>,
  isTestable: connectorSpec.test.enabled,
  actions: [],
});

const githubModel = transformSpecToActionTypeModel(
  buildSpecResponse(connectorsSpecs.GithubConnector),
  docLinks
);
const elasticsearchModel = transformSpecToActionTypeModel(
  buildSpecResponse(connectorsSpecs.Elasticsearch),
  docLinks
);

const onFormData = jest.fn();

const FormFixture = ({
  model,
  authMode,
  hiddenAuthTypes,
}: {
  model: typeof githubModel;
  authMode?: ActionConnectorFieldsProps['authMode'];
  hiddenAuthTypes?: ActionConnectorFieldsProps['hiddenAuthTypes'];
}) => {
  const { form } = useForm({
    defaultValue: {
      actionTypeId: model.id,
      isDeprecated: false,
      config: {},
      secrets: {},
    },
    serializer: model.connectorForm?.serializer,
    deserializer: model.connectorForm?.deserializer,
  });
  const FieldsComponent = model.actionConnectorFields;
  if (!FieldsComponent) return null;
  return (
    <Form form={form}>
      <Suspense fallback={null}>
        <FieldsComponent
          readOnly={false}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          authMode={authMode}
          hiddenAuthTypes={hiddenAuthTypes}
        />
      </Suspense>
      <button data-test-subj="readFormData" onClick={() => onFormData(form.getFormData())} />
    </Form>
  );
};

const renderForm = (props: React.ComponentProps<typeof FormFixture>) =>
  render(
    <I18nProvider>
      <FormFixture {...props} />
    </I18nProvider>
  );

describe('SpecConnectorFormFields auth filtering', () => {
  // The connector fields load these modules lazily. Importing them up front keeps that cold
  // import out of the first test's time budget.
  beforeAll(async () => {
    await Promise.all([import('@kbn/response-ops-form-generator'), import('@elastic/eui')]);
  }, 60_000);

  beforeEach(() => jest.clearAllMocks());

  it('shows all auth options by default for GitHub', async () => {
    renderForm({ model: githubModel });

    expect(
      await screen.findByTestId('form-generator-field-secrets-oauth_authorization_code')
    ).toBeInTheDocument();
    expect(screen.getByTestId('form-generator-field-secrets-bearer')).toBeInTheDocument();
  });

  it('hides per-user OAuth and submits bearer authType when authMode is shared', async () => {
    renderForm({ model: githubModel, authMode: 'shared' });

    expect(await screen.findByTestId('generator-field-secrets-token')).toBeInTheDocument();
    expect(
      screen.queryByTestId('form-generator-field-secrets-oauth_authorization_code')
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('readFormData'));

    expect(onFormData).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ authType: 'bearer' }),
        secrets: expect.objectContaining({ authType: 'bearer' }),
      })
    );
  });

  it('hides auth types listed in hiddenAuthTypes for GitHub', async () => {
    renderForm({ model: githubModel, hiddenAuthTypes: ['oauth_authorization_code'] });

    expect(await screen.findByTestId('generator-field-secrets-token')).toBeInTheDocument();
    expect(
      screen.queryByTestId('form-generator-field-secrets-oauth_authorization_code')
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('readFormData'));

    expect(onFormData).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ authType: 'bearer' }),
        secrets: expect.objectContaining({ authType: 'bearer' }),
      })
    );
  });

  it('hides a specific shared auth type via hiddenAuthTypes for Elasticsearch', async () => {
    renderForm({ model: elasticsearchModel, hiddenAuthTypes: ['basic'] });

    expect(await screen.findByTestId('generator-field-secrets-Authorization')).toBeInTheDocument();
    expect(screen.queryByTestId('form-generator-field-secrets-basic')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('readFormData'));

    expect(onFormData).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ authType: 'api_key_header' }),
        secrets: expect.objectContaining({ authType: 'api_key_header' }),
      })
    );
  });
});
