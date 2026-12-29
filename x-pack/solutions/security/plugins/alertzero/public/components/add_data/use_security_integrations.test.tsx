/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { screen, waitFor } from '@testing-library/react';
import { useSecurityIntegrations } from './use_security_integrations';
import { TEST_PACKAGES, httpError, renderWithServices } from './add_data.mock';

const Probe: React.FC = () => {
  const { status, packages } = useSecurityIntegrations();
  return (
    <div data-test-subj="probe" data-status={status}>
      {packages.length}
    </div>
  );
};

const probe = () => screen.getByTestId('probe');

const waitForStatus = (status: string) =>
  waitFor(() => expect(probe()).toHaveAttribute('data-status', status));

describe('useSecurityIntegrations', () => {
  it('returns the Fleet packages', async () => {
    renderWithServices(<Probe />);

    expect(probe()).toHaveAttribute('data-status', 'loading');
    await waitForStatus('success');
    expect(probe()).toHaveTextContent(String(TEST_PACKAGES.length));
  });

  it('tolerates a response without items', async () => {
    renderWithServices(<Probe />, { get: jest.fn().mockResolvedValue({}) });

    await waitForStatus('success');
    expect(probe()).toHaveTextContent('0');
  });

  it('reports no access without the Fleet read capability and skips the request', () => {
    const { get } = renderWithServices(<Probe />, { canReadFleet: false });

    expect(probe()).toHaveAttribute('data-status', 'noAccess');
    expect(get).not.toHaveBeenCalled();
  });

  it.each([403, 404])('reports no access when Fleet answers %s', async (status) => {
    renderWithServices(<Probe />, { get: jest.fn().mockRejectedValue(httpError(status)) });

    await waitForStatus('noAccess');
  });

  it('reports other failures as errors', async () => {
    renderWithServices(<Probe />, { get: jest.fn().mockRejectedValue(httpError(400)) });

    await waitForStatus('error');
  });
});
