/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlyoutBody, EuiFlyoutHeader, EuiTitle } from '@elastic/eui';
import type { BoostFetchError } from '../../api';
import { LoadErrorState, LoadingState } from '../page_states';

interface FlyoutQuery {
  error: BoostFetchError | null;
  isFetching: boolean;
  refetch: () => unknown;
}

interface FlyoutLoadStateProps {
  title: string;
  /** The id of the title, which labels the flyout. */
  titleId: string;
  /** What the flyout needs before it can show its form. */
  queries: readonly FlyoutQuery[];
}

/** A flyout's title above a spinner while what it needs loads, or the error if that failed. */
export const FlyoutLoadState = ({ title, titleId, queries }: FlyoutLoadStateProps) => {
  const failed = queries.filter(({ error, isFetching }) => error && !isFetching);
  const error = failed[0]?.error;

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>{title}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {error ? (
          <LoadErrorState
            message={error.body?.message ?? error.message}
            onRetry={() => failed.forEach(({ refetch }) => refetch())}
          />
        ) : (
          <LoadingState />
        )}
      </EuiFlyoutBody>
    </>
  );
};
