/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { LOCAL_INDICES, resolveIndices } from '../../../common/indices';
import { RemoteClustersCallout } from './remote_clusters_callout';

const mockFetch = jest.fn();
const mockApiClient = { fetch: (...args: unknown[]) => mockFetch(...args) };
jest.mock('../../hooks/use_api_client', () => ({ useApiClient: () => mockApiClient }));

const mockUseIndices = jest.fn();
jest.mock('../../hooks/use_indices', () => ({ useIndices: () => mockUseIndices() }));

const renderCallout = () =>
  render(<RemoteClustersCallout />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockUseIndices.mockReturnValue({ indices: resolveIndices(['eu-west']), isLoading: false });
});

describe('RemoteClustersCallout', () => {
  it('names the clusters that are down as partial results', async () => {
    mockFetch.mockResolvedValue({
      clusters: [
        { name: 'eu-west', isConnected: false, problem: 'unreachable', hasSessionSummaries: false },
        { name: 'us-east', isConnected: true, problem: null, hasSessionSummaries: true },
      ],
    });
    renderCallout();

    const callout = await screen.findByTestId('digitalExperienceRemoteClustersDown');
    expect(callout).toHaveTextContent('Showing partial results');
    expect(callout).toHaveTextContent('eu-west');
    expect(callout).not.toHaveTextContent('us-east');
    expect(
      screen.queryByTestId('digitalExperienceRemoteClustersNoSummaries')
    ).not.toBeInTheDocument();
  });

  it('names the connected clusters without session summaries', async () => {
    mockFetch.mockResolvedValue({
      clusters: [{ name: 'eu-west', isConnected: true, problem: null, hasSessionSummaries: false }],
    });
    renderCallout();

    const callout = await screen.findByTestId('digitalExperienceRemoteClustersNoSummaries');
    expect(callout).toHaveTextContent('eu-west');
    expect(screen.queryByTestId('digitalExperienceRemoteClustersDown')).not.toBeInTheDocument();
  });

  it('shows nothing while every remote cluster is fine', async () => {
    mockFetch.mockResolvedValue({
      clusters: [{ name: 'eu-west', isConnected: true, problem: null, hasSessionSummaries: true }],
    });
    const { container } = renderCallout();

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the status can not be read', async () => {
    mockFetch.mockRejectedValue(new Error('Boom'));
    const { container } = renderCallout();

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('says a selected cluster this cluster no longer has was not found, not that it is not connected', async () => {
    mockFetch.mockResolvedValue({
      clusters: [
        { name: 'gone', isConnected: false, problem: 'removed', hasSessionSummaries: false },
      ],
    });
    renderCallout();

    const callout = await screen.findByTestId('digitalExperienceRemoteClustersRemoved');
    expect(callout).toHaveTextContent('gone');
    expect(callout).toHaveTextContent('no longer set up');
    expect(screen.queryByTestId('digitalExperienceRemoteClustersDown')).not.toBeInTheDocument();
  });

  it('says a cluster that could not be searched is not a connection problem, and to check the role', async () => {
    mockFetch.mockResolvedValue({
      clusters: [
        { name: 'eu-west', isConnected: false, problem: 'failed', hasSessionSummaries: null },
      ],
    });
    renderCallout();

    const callout = await screen.findByTestId('digitalExperienceRemoteClustersFailed');
    expect(callout).toHaveTextContent('eu-west');
    expect(callout).toHaveTextContent('could not be searched');
    expect(screen.queryByTestId('digitalExperienceRemoteClustersDown')).not.toBeInTheDocument();
  });

  it('reads the status again when the remote clusters change', async () => {
    mockFetch.mockResolvedValue({ clusters: [] });
    const { rerender } = renderCallout();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    mockUseIndices.mockReturnValue({
      indices: resolveIndices(['eu-west', 'us-east']),
      isLoading: false,
    });
    rerender(<RemoteClustersCallout />);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  });

  it('does not read the status while only this cluster is searched', async () => {
    mockUseIndices.mockReturnValue({ indices: LOCAL_INDICES, isLoading: false });
    const { container } = renderCallout();

    expect(container).toBeEmptyDOMElement();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
