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
import { useOwnershipApiActions } from '../../../data/ownership/use_ownership_api';
import { WikiOnlyServiceFlyout } from './wiki_only_service';

jest.mock('../../../data/ownership/use_ownership_api');
jest.mock('../../ownership/service_flyout', () => ({
  ServiceFlyout: ({ id }: { id: string }) => <div data-test-subj="serviceFlyout">{id}</div>,
}));

describe('WikiOnlyServiceFlyout', () => {
  it('records the service as suggested once, then shows the same service flyout', async () => {
    const mutateAsync = jest.fn().mockResolvedValue({});
    (useOwnershipApiActions as jest.Mock).mockReturnValue({ recordSeenService: { mutateAsync } });
    render(
      <EuiProvider>
        <I18nProvider>
          <WikiOnlyServiceFlyout id="payment" onClose={jest.fn()} />
        </I18nProvider>
      </EuiProvider>
    );
    expect(await screen.findByTestId('serviceFlyout')).toHaveTextContent('payment');
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ name: 'payment' }));
  });
});
