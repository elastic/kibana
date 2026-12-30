/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { Suspense } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { docLinksServiceMock } from '@kbn/core/public/mocks';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { connectorsSpecs, getSupportedActionNames } from '@kbn/connector-specs';
import { serializeConnectorSpec } from '@kbn/connector-specs/src/lib/serialize_connector_spec';
import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import type { ConnectorFormHiddenSection } from '../types/action_types';
import type { ConnectorSpecResponse } from './action_type_model_utils';
import { transformSpecToActionTypeModel } from './action_type_model_utils';

const docLinks = docLinksServiceMock.createStartContract();

const spec: ConnectorSpecResponse = {
  metadata: {
    id: '.multi-action',
    displayName: 'Multi action',
    description: 'A connector with several actions',
    minimumLicense: 'basic',
    supportedFeatureIds: ['alerting'],
  },
  schema: serializeConnectorSpec(connectorsSpecs.AlienVaultOTXConnector).schema as Record<
    string,
    unknown
  >,
  isTestable: false,
  actions: [
    { name: 'first', description: 'First', isTool: true },
    { name: 'second', description: 'Second', isTool: true },
  ],
};

const { actionConnectorFields: FieldsComponent } = transformSpecToActionTypeModel(spec, docLinks);

const onFormData = jest.fn();

const FormFixture = ({ hiddenSections }: { hiddenSections?: ConnectorFormHiddenSection[] }) => {
  const { form } = useForm({ defaultValue: { config: { selectedActions: ['first'] } } });
  if (!FieldsComponent) return null;
  return (
    <Form form={form}>
      <Suspense fallback={null}>
        <FieldsComponent
          readOnly={false}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          hiddenSections={hiddenSections}
        />
      </Suspense>
      <button data-test-subj="readFormData" onClick={() => onFormData(form.getFormData())} />
    </Form>
  );
};

const renderForm = (hiddenSections?: ConnectorFormHiddenSection[]) =>
  render(
    <I18nProvider>
      <FormFixture hiddenSections={hiddenSections} />
    </I18nProvider>
  );

describe('SpecConnectorFormFields hiddenSections', () => {
  // The connector fields load these modules lazily. Importing them up front keeps that cold
  // import out of the first test's time budget.
  beforeAll(async () => {
    await Promise.all([import('@kbn/response-ops-form-generator'), import('@elastic/eui')]);
  }, 60_000);

  beforeEach(() => jest.clearAllMocks());

  it('shows the action selector by default', async () => {
    renderForm();

    expect(await screen.findByTestId('connectorActionSelectorTable')).toBeInTheDocument();
  });

  it('hides the action selector but keeps its field registered with the selected actions', async () => {
    renderForm(['actions']);

    // The connector fields load lazily; the spec's own fields show once they are in.
    await screen.findByTestId('generator-field-secrets-X-OTX-API-KEY');
    await userEvent.click(screen.getByTestId('readFormData'));

    expect(screen.queryByTestId('connectorActionSelectorTable')).not.toBeInTheDocument();
    expect(onFormData).toHaveBeenCalledWith(
      expect.objectContaining({ config: expect.objectContaining({ selectedActions: ['first'] }) })
    );
  });
});

describe('SpecConnectorFormFields auth type', () => {
  const { PagerdutyConnector, Slack } = connectorsSpecs;

  const renderAuthForm = (connectorSpec: ConnectorSpec, authType: string) => {
    const { actionConnectorFields: ConnectorFields } = transformSpecToActionTypeModel(
      {
        ...spec,
        metadata: connectorSpec.metadata,
        schema: serializeConnectorSpec(connectorSpec).schema as Record<string, unknown>,
        actions: Object.entries(connectorSpec.actions).map(
          ([name, { isTool = false, scope, supportedAuthTypes }]) => ({
            name,
            isTool,
            scope,
            ...(supportedAuthTypes ? { supportedAuthTypes: [...supportedAuthTypes] } : {}),
          })
        ),
      },
      docLinks
    );

    const ConnectorForm = () => {
      const { form } = useForm({ defaultValue: { secrets: { authType } } });
      if (!ConnectorFields) return null;
      return (
        <Form form={form}>
          <Suspense fallback={null}>
            <ConnectorFields
              readOnly={false}
              isEdit={false}
              registerPreSubmitValidator={() => {}}
            />
          </Suspense>
          <button data-test-subj="readFormData" onClick={() => onFormData(form.getFormData())} />
        </Form>
      );
    };

    render(
      <I18nProvider>
        <ConnectorForm />
      </I18nProvider>
    );
  };

  const readSelectedActions = async (): Promise<string[]> => {
    await userEvent.click(screen.getByTestId('readFormData'));
    return onFormData.mock.lastCall[0].config.selectedActions;
  };

  it('selects only actions the auth type can run, also after the auth type changes', async () => {
    renderAuthForm(Slack, 'webhook');

    await userEvent.click(await screen.findByRole('button', { name: 'Custom' }));
    expect(await readSelectedActions()).toEqual(getSupportedActionNames(Slack, 'webhook'));

    await userEvent.click(screen.getByRole('radio', { name: /bot token/i }));
    await waitFor(async () => {
      const selected = await readSelectedActions();
      expect(selected.length).toBeGreaterThan(0);
      expect(getSupportedActionNames(Slack, 'bearer')).toEqual(expect.arrayContaining(selected));
    });
  });

  it('selects only sendEvent for a PagerDuty integration key', async () => {
    renderAuthForm(PagerdutyConnector, 'pagerduty_integration_key');

    await userEvent.click(await screen.findByRole('button', { name: 'Custom' }));

    expect(await readSelectedActions()).toEqual(['sendEvent']);
  });
});
