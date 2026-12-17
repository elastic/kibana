/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { ApdexThreshold } from '../../../../../common/apdex';
import { useApiClient } from '../../../../hooks/use_api_client';
import { ApdexThresholdPopover } from './apdex_threshold_popover';

jest.mock('../../../../hooks/use_api_client');

const ENDPOINT = 'PUT /internal/digital_experience/applications/{serviceName}/apdex_threshold';

const fetch = jest.fn();
const onSaved = jest.fn();

const renderPopover = (threshold: ApdexThreshold = { thresholdMs: 3000, isDefault: true }) => {
  render(
    <I18nProvider>
      <EuiProvider>
        <ApdexThresholdPopover serviceName="shop" threshold={threshold} onSaved={onSaved} />
      </EuiProvider>
    </I18nProvider>
  );
  fireEvent.click(screen.getByTestId('digitalExperienceOverviewApdexEdit'));
};

const input = () => screen.getByTestId('digitalExperienceApdexThresholdInput');
const save = () => screen.getByTestId('digitalExperienceApdexThresholdSave');

beforeEach(() => {
  fetch.mockReset().mockResolvedValue({ thresholdMs: 2000, isDefault: false });
  onSaved.mockReset();
  jest
    .mocked(useApiClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof useApiClient>);
});

describe('ApdexThresholdPopover', () => {
  it('starts from the current target in seconds', () => {
    renderPopover({ thresholdMs: 2500, isDefault: false });

    expect(input()).toHaveValue(2.5);
  });

  it('says that T also rates the sessions', () => {
    renderPopover();

    expect(screen.getByTestId('digitalExperienceApdexThresholdRatingNote')).toHaveTextContent(
      "T also rates this application's sessions"
    );
  });

  it('sends the target in milliseconds and calls onSaved', async () => {
    renderPopover();

    fireEvent.change(input(), { target: { value: '2' } });
    fireEvent.click(save());

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(ENDPOINT, {
      params: { path: { serviceName: 'shop' }, body: { thresholdMs: 2000 } },
    });
  });

  it('does not flag 1.15 s as invalid and saves it as 1150 ms', async () => {
    renderPopover();

    fireEvent.change(input(), { target: { value: '1.15' } });

    expect(input()).toHaveAttribute('step', 'any');
    expect(input()).not.toBeInvalid();
    fireEvent.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(ENDPOINT, {
      params: { path: { serviceName: 'shop' }, body: { thresholdMs: 1150 } },
    });
  });

  it.each(['0.05', '61', ''])('does not save %p, out of bounds or empty', (value) => {
    renderPopover();

    fireEvent.change(input(), { target: { value } });

    expect(save()).toBeDisabled();
    fireEvent.click(save());
    expect(fetch).not.toHaveBeenCalled();
  });

  it('accepts the bounds', () => {
    renderPopover();

    fireEvent.change(input(), { target: { value: '0.1' } });
    expect(save()).toBeEnabled();
    fireEvent.change(input(), { target: { value: '60' } });
    expect(save()).toBeEnabled();
  });

  it('sends null on reset and calls onSaved', async () => {
    renderPopover({ thresholdMs: 2000, isDefault: false });

    fireEvent.click(screen.getByTestId('digitalExperienceApdexThresholdReset'));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(ENDPOINT, {
      params: { path: { serviceName: 'shop' }, body: { thresholdMs: null } },
    });
  });

  it('shows the error and does not call onSaved when saving fails', async () => {
    fetch.mockRejectedValue(new Error('Forbidden'));
    renderPopover();

    fireEvent.change(input(), { target: { value: '2' } });
    fireEvent.click(save());

    expect(await screen.findByText('Forbidden')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
