/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { FormProvider } from 'react-hook-form';
import type {
  ExternalSourceTypeAvailability,
  ListExternalSourceTypesResponse,
} from '@kbn/alerting-v2-schemas';
import { CoreStart } from '@kbn/core-di-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import type { ExternalSourceListItem } from '../../lib/external_sources/external_source_list_item';
import { createDiTestWrapper } from '../../test_utils/di_test_wrapper';
import { ExternalSourceForm } from './external_source_form';
import { useExternalSourceForm } from './use_external_source_form';

const EXISTING_SOURCE: ExternalSourceListItem = {
  id: 'source-1',
  name: 'Production Datadog',
  type: 'datadog',
  kind: 'alert',
  tags: [],
  routingTags: [],
  connectorId: 'connector-1',
};

const datadog = (
  available: boolean,
  checks: ExternalSourceTypeAvailability['checks']
): ExternalSourceTypeAvailability => ({
  type: 'datadog',
  connector_type_id: '.datadog',
  available,
  ...(checks.connector_type_registered ? { minimum_license_required: 'enterprise' } : {}),
  checks,
});

const typesResponse = (
  entry: ExternalSourceTypeAvailability,
  inboundEventsEnabled = true
): ListExternalSourceTypesResponse => ({
  inbound_events_enabled: inboundEventsEnabled,
  types: [entry],
});

const AVAILABLE = typesResponse(
  datadog(true, {
    connector_type_registered: true,
    enabled_in_config: true,
    enabled_in_license: true,
  })
);

const LICENSE_BLOCKED = typesResponse(
  datadog(false, {
    connector_type_registered: true,
    enabled_in_config: true,
    enabled_in_license: false,
  })
);

const CONFIG_DISABLED = typesResponse(
  datadog(false, {
    connector_type_registered: true,
    enabled_in_config: false,
    enabled_in_license: true,
  })
);

const NOT_REGISTERED = typesResponse(
  datadog(false, {
    connector_type_registered: false,
    enabled_in_config: false,
    enabled_in_license: false,
  })
);

const INBOUND_EVENTS_DISABLED = typesResponse(
  datadog(false, {
    connector_type_registered: true,
    enabled_in_config: true,
    enabled_in_license: true,
  }),
  false
);

const FormHarness = ({ isEditMode = false }: { isEditMode?: boolean }) => {
  const { methods } = useExternalSourceForm({
    initialValues: isEditMode ? EXISTING_SOURCE : undefined,
    onSubmit: jest.fn(),
  });

  return (
    <FormProvider {...methods}>
      <ExternalSourceForm isEditMode={isEditMode} />
    </FormProvider>
  );
};

const renderForm = ({
  isEditMode = false,
  types,
  error,
}: {
  isEditMode?: boolean;
  types?: Promise<ListExternalSourceTypesResponse> | ListExternalSourceTypesResponse;
  error?: Error;
} = {}) => {
  const http = httpServiceMock.createStartContract();
  const notifications = notificationServiceMock.createStartContract();
  if (error !== undefined) {
    http.get.mockRejectedValue(error);
  } else if (types !== undefined) {
    http.get.mockReturnValue(types instanceof Promise ? types : Promise.resolve(types));
  }
  const { Wrapper } = createDiTestWrapper((container) => {
    container.bind(CoreStart('http')).toConstantValue(http);
    container.bind(CoreStart('notifications')).toConstantValue(notifications);
  });

  render(<FormHarness isEditMode={isEditMode} />, { wrapper: Wrapper });

  return { http, notifications };
};

const openTypeOptions = async () => {
  const user = userEvent.setup({ delay: null });
  await user.click(
    within(screen.getByTestId('externalSourceTypeInput')).getByTestId('comboBoxSearchInput')
  );
  return user;
};

const expectDatadogOption = async (present: boolean) => {
  await openTypeOptions();
  await waitFor(() => {
    const option = screen.queryByRole('option', { name: 'Datadog' });
    if (present) {
      expect(option).toBeInTheDocument();
    } else {
      expect(option).not.toBeInTheDocument();
    }
  });
};

describe('ExternalSourceForm source type', () => {
  it('offers an available type', async () => {
    renderForm({ types: AVAILABLE });

    await expectDatadogOption(true);
  });

  it('hides a type blocked by the license', async () => {
    renderForm({ types: LICENSE_BLOCKED });

    await expectDatadogOption(false);
  });

  it('hides a type disabled in the Kibana configuration', async () => {
    renderForm({ types: CONFIG_DISABLED });

    await expectDatadogOption(false);
  });

  it('hides a type that is not registered on this deployment', async () => {
    renderForm({ types: NOT_REGISTERED });

    await expectDatadogOption(false);
  });

  it('hides every type when inbound events are disabled', async () => {
    renderForm({ types: INBOUND_EVENTS_DISABLED });

    await expectDatadogOption(false);
  });

  it('keeps every client type while the availability request is loading', async () => {
    renderForm({ types: new Promise(() => undefined) });

    await expectDatadogOption(true);
  });

  it('keeps every client type when the availability request fails', async () => {
    const error = new Error('types failed');
    const { notifications } = renderForm({ error });

    await waitFor(() =>
      expect(notifications.toasts.addError).toHaveBeenCalledWith(error, {
        title: 'Failed to load external source types',
      })
    );
    await expectDatadogOption(true);
  });

  it('clears a selected type that the cluster cannot create', async () => {
    let resolveTypes: ((value: ListExternalSourceTypesResponse) => void) | undefined;
    const types = new Promise<ListExternalSourceTypesResponse>((resolve) => {
      resolveTypes = resolve;
    });
    renderForm({ types });
    const user = await openTypeOptions();
    await user.click(await screen.findByRole('option', { name: 'Datadog' }));

    const typeInput = () =>
      within(screen.getByTestId('externalSourceTypeInput')).getByTestId('comboBoxSearchInput');
    expect(typeInput()).toHaveValue('Datadog');

    if (resolveTypes === undefined) {
      throw new Error('The availability request never started.');
    }
    resolveTypes(LICENSE_BLOCKED);

    await waitFor(() => expect(typeInput()).toHaveValue(''));
  });

  it('keeps the saved type in edit mode when that type is unavailable', () => {
    renderForm({ isEditMode: true, types: LICENSE_BLOCKED });

    const typeInput = within(screen.getByTestId('externalSourceTypeInput')).getByTestId(
      'comboBoxSearchInput'
    );
    expect(typeInput).toHaveValue('Datadog');
    expect(typeInput).toBeDisabled();
  });
});
