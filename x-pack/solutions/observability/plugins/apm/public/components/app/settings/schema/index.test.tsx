/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core-http-browser';
import { createHttpFetchError } from '@kbn/core-http-browser-mocks';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { MockApmPluginContextWrapper } from '../../../../context/apm_plugin/mock_apm_plugin_context';
import { FETCHER_OPERATION_IDS } from '../../../../hooks/fetcher_operation_ids';
import { FETCH_STATUS, useFetcher } from '../../../../hooks/use_fetcher';
import { Schema } from '.';

jest.mock('../../../../hooks/use_fetcher', () => ({
  ...jest.requireActual('../../../../hooks/use_fetcher'),
  useFetcher: jest.fn(),
}));

const useFetcherMock = jest.mocked(useFetcher);

const migratedResponse = {
  has_cloud_agent_policy: true,
  has_cloud_apm_package_policy: true,
  cloud_apm_migration_enabled: true,
  has_required_role: true,
  cloud_apm_package_policy: { id: 'elastic-cloud-apm', package: { name: 'apm', version: '9.6.0' } },
  has_apm_integrations: true,
};

const refetch = jest.fn();

const renderSchema = (
  result: Pick<ReturnType<typeof useFetcher>, 'status' | 'error'> & { data?: object }
) => {
  useFetcherMock.mockReturnValue({ data: undefined, refetch, ...result });

  return renderWithI18n(
    <MockApmPluginContextWrapper>
      <Schema />
    </MockApmPluginContextWrapper>
  );
};

describe('Schema', () => {
  beforeEach(() => {
    refetch.mockClear();
    window.localStorage.clear();
  });

  it('shows a spinner while the migration check loads', () => {
    renderSchema({ status: FETCH_STATUS.LOADING });

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByTestId('apmSchemaErrorPrompt')).not.toBeInTheDocument();
  });

  it('shows an error instead of the spinner when the migration check fails', () => {
    const error = createHttpFetchError('Internal Server Error', undefined, undefined, undefined, {
      message: 'Fleet is not available',
      statusCode: 500,
    }) as IHttpFetchError<ResponseErrorBody>;

    renderSchema({ status: FETCH_STATUS.FAILURE, error });

    expect(screen.getByTestId('apmSchemaErrorPrompt')).toHaveTextContent('Fleet is not available');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('apmSchemaOverviewSwitchToElasticAgentButton')
    ).not.toBeInTheDocument();
  });

  it('reports a failed migration check to APM RUM without showing a toast', () => {
    renderSchema({ status: FETCH_STATUS.FAILURE });

    expect(useFetcherMock).toHaveBeenCalledWith(
      expect.any(Function),
      [],
      expect.objectContaining({
        showToastOnError: false,
        operationId: FETCHER_OPERATION_IDS.FETCH_SCHEMA_MIGRATION_CHECK,
      })
    );
  });

  it('requests the migration check again when clicking try again', () => {
    renderSchema({ status: FETCH_STATUS.FAILURE });

    fireEvent.click(screen.getByTestId('apmSchemaErrorRetryButton'));

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('offers an upgrade when there is a newer apm package', () => {
    renderSchema({
      status: FETCH_STATUS.SUCCESS,
      data: { ...migratedResponse, latest_apm_package_version: '9.7.0' },
    });

    expect(screen.getByText('APM integration upgrade available!')).toBeInTheDocument();
  });

  it('does not offer an upgrade when the latest apm package version is unknown', () => {
    renderSchema({ status: FETCH_STATUS.SUCCESS, data: migratedResponse });

    expect(screen.getByText('Elastic Agent successfully setup!')).toBeInTheDocument();
    expect(screen.queryByText('APM integration upgrade available!')).not.toBeInTheDocument();
  });
});
