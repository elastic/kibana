/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LABELED_PROFILE_NAME } from '../../../common/profiles';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { coreMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { getProfileDeletedRulesApiPath, getRuleFallbacksApiPath } from '../../../common/api_paths';
import { SearchBoostServicesProvider } from '../../services_context';
import { mockProfiles, mockRules } from '../test_utils/mock_boost_data';
import { createFetchError } from '../test_utils/create_fetch_error';
import type { DeleteTarget } from './delete_confirmation';
import { DeleteConfirmation } from './delete_confirmation';

const CATALOG_RULE = mockRules.find(({ name }) => name === 'catalog')!;
const CATALOG_FAST_PROFILE = mockProfiles.find(({ name }) => name === 'catalog-fast')!;

const createServices = () => {
  const services = coreMock.createStart();
  services.http.get.mockImplementation(async (path: unknown) =>
    path === getRuleFallbacksApiPath('catalog')
      ? {
          fallbacks: [
            {
              name: 'catalog-products',
              nextRuleName: 'default_indices',
              nextProfileName: LABELED_PROFILE_NAME.defaultIndices,
            },
          ],
        }
      : { rules: [{ name: 'catalog', fallbacks: [] }] }
  );
  return services;
};

// Failed queries are expected here, so react-query doesn't need to log them.
const createQueryClient = () =>
  new QueryClient({ logger: { log: () => {}, warn: () => {}, error: () => {} } });

const renderConfirmation = (target: DeleteTarget, services = createServices()) => {
  const onClose = jest.fn();
  render(
    <I18nProvider>
      <SearchBoostServicesProvider services={services}>
        <QueryClientProvider client={createQueryClient()}>
          <DeleteConfirmation target={target} onClose={onClose} />
        </QueryClientProvider>
      </SearchBoostServicesProvider>
    </I18nProvider>
  );
  return { services, onClose };
};

describe('DeleteConfirmation', () => {
  it('loads what the rule applies to and what each falls back to', async () => {
    const { services } = renderConfirmation({ kind: 'rule', rule: CATALOG_RULE });

    expect(screen.getByTestId('searchBoostModalLoading')).toBeInTheDocument();
    expect(await screen.findByTestId('searchBoostDeleteRuleModalTableRow')).toHaveTextContent(
      `catalog-productsdefault_indices${LABELED_PROFILE_NAME.defaultIndices}`
    );
    expect(services.http.get).toHaveBeenCalledWith(
      '/internal/search_boost/rules/catalog/fallbacks',
      { signal: expect.any(AbortSignal) }
    );
  });

  it('loads the rules deleting the profile also deletes', async () => {
    const { services } = renderConfirmation({ kind: 'profile', profile: CATALOG_FAST_PROFILE });

    expect(await screen.findByTestId('searchBoostDeletedRule')).toHaveTextContent('catalog');
    expect(services.http.get).toHaveBeenCalledWith(getProfileDeletedRulesApiPath('catalog-fast'), {
      signal: expect.any(AbortSignal),
    });
  });

  it("shows the server's message when loading fails, and loads again", async () => {
    const services = createServices();
    services.http.get.mockRejectedValueOnce(
      createFetchError({ response: undefined, body: { message: 'Request timed out' } })
    );
    renderConfirmation({ kind: 'rule', rule: CATALOG_RULE }, services);

    expect(await screen.findByTestId('searchBoostModalLoadError')).toHaveTextContent(
      'Request timed out'
    );
    expect(screen.getByRole('button', { name: 'Delete rule' })).toBeDisabled();

    await userEvent.click(screen.getByTestId('searchBoostModalRetryLoad'));

    expect(await screen.findByTestId('searchBoostDeleteRuleModalTableRow')).toBeInTheDocument();
  });

  it('deletes once confirmed, showing progress, then closes', async () => {
    const services = createServices();
    let finishDelete: () => void = () => {};
    services.http.delete.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishDelete = () => resolve({});
        })
    );
    const { onClose } = renderConfirmation({ kind: 'rule', rule: CATALOG_RULE }, services);

    await screen.findByTestId('searchBoostDeleteRuleModalTableRow');
    await userEvent.click(screen.getByRole('button', { name: 'Delete rule' }));

    expect(screen.getByTestId('searchBoostModalConfirm')).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();

    finishDelete();

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
      'Deleted boost rule "catalog"'
    );
  });

  it('closes with an error toast when deleting fails', async () => {
    const services = createServices();
    services.http.delete.mockRejectedValueOnce(
      createFetchError({
        response: new Response(null, { status: 500, statusText: 'Internal Server Error' }),
        body: { message: 'Something broke' },
      })
    );
    const { onClose } = renderConfirmation(
      { kind: 'profile', profile: CATALOG_FAST_PROFILE },
      services
    );

    await screen.findByTestId('searchBoostDeletedRule');
    await userEvent.click(screen.getByRole('button', { name: 'Delete 1 profile and 1 rule' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(services.notifications.toasts.addDanger).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Unable to delete boost profile' }),
      expect.anything()
    );
  });

  it('closes without deleting on Cancel', async () => {
    const { services, onClose } = renderConfirmation({ kind: 'rule', rule: CATALOG_RULE });

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(services.http.delete).not.toHaveBeenCalled();
  });
});
