/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BoostFetchError } from '../../api';
import { FlyoutLoadState } from './flyout_load_state';

const MISSING_MESSAGE = 'Elasticsearch has no default rule for indices.';

const createQuery = ({
  error = null,
  isFetching = false,
}: { error?: BoostFetchError | null; isFetching?: boolean } = {}) => ({
  error,
  isFetching,
  refetch: jest.fn(),
});

const renderLoadState = (queries: Array<ReturnType<typeof createQuery>>, missingMessage?: string) =>
  render(
    <FlyoutLoadState
      title="Edit project default for indices"
      titleId="title"
      queries={queries}
      missingMessage={missingMessage}
    />
  );

describe('FlyoutLoadState', () => {
  it('keeps loading while a query fetches, even with what the form needs missing', () => {
    renderLoadState([createQuery({ isFetching: true }), createQuery()], MISSING_MESSAGE);

    expect(screen.getByTestId('searchBoostLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('searchBoostLoadError')).not.toBeInTheDocument();
  });

  it('shows what the form needs is missing once loaded, and retry fetches every query again', async () => {
    const queries = [createQuery(), createQuery()];
    renderLoadState(queries, MISSING_MESSAGE);

    expect(screen.getByTestId('searchBoostLoadError')).toHaveTextContent(MISSING_MESSAGE);

    await userEvent.click(screen.getByTestId('searchBoostLoadRetry'));
    queries.forEach(({ refetch }) => expect(refetch).toHaveBeenCalledTimes(1));
  });

  it('shows the error of a failed query over what is missing, and retries only that query', async () => {
    const failed = createQuery({ error: new Error('Something broke') as BoostFetchError });
    const loaded = createQuery();
    renderLoadState([failed, loaded], MISSING_MESSAGE);

    expect(screen.getByTestId('searchBoostLoadError')).toHaveTextContent('Something broke');

    await userEvent.click(screen.getByTestId('searchBoostLoadRetry'));
    expect(failed.refetch).toHaveBeenCalledTimes(1);
    expect(loaded.refetch).not.toHaveBeenCalled();
  });
});
