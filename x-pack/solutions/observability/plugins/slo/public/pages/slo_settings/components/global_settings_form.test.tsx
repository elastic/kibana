/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import React from 'react';
import { render } from '../../../utils/test_helper';
import { usePutGlobalSettings } from '../hooks/use_put_global_settings';
import { GlobalSettingsForm } from './global_settings_form';

jest.mock('../hooks/use_put_global_settings');

const usePutGlobalSettingsMock = usePutGlobalSettings as jest.Mock;

const UPDATED_AT = '2026-11-20T10:00:00.000Z';

const neverSaved: GetSLOGlobalSettingsResponse = {
  sliRetention: {
    enabled: false,
    periodDays: 365,
    updatedAt: null,
    effective: { enabled: false, periodDays: 365, source: 'default' },
  },
  sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
};

const savedEnabled: GetSLOGlobalSettingsResponse = {
  sliRetention: {
    enabled: true,
    periodDays: 400,
    updatedAt: UPDATED_AT,
    effective: { enabled: true, periodDays: 400, source: 'settings' },
  },
  sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
};

const overriddenNeverSaved: GetSLOGlobalSettingsResponse = {
  sliRetention: {
    enabled: false,
    periodDays: 365,
    updatedAt: null,
    effective: { enabled: true, periodDays: 200, source: 'config' },
  },
  sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
};

const savedWeeklyPending: GetSLOGlobalSettingsResponse = {
  ...savedEnabled,
  sliIndexRounding: {
    rounding: 'weekly',
    source: 'settings',
    updatedAt: UPDATED_AT,
    schedule: [
      { from: null, rounding: 'legacy' },
      { from: '2999-01-01T00:00:00.000Z', rounding: 'weekly' },
    ],
  },
};

const mockRefresh = jest.fn();

const renderForm = (settings: GetSLOGlobalSettingsResponse) =>
  render(<GlobalSettingsForm settings={settings} onRefresh={mockRefresh} isRefreshing={false} />);

const getSwitch = () => screen.getByTestId('sloGlobalSettingsRetentionSwitch');
const getPeriod = () => screen.getByTestId('sloGlobalSettingsRetentionPeriod');
const getSaveButton = () => screen.getByTestId('sloGlobalSettingsSaveButton');
const getRoundingSelect = () => screen.getByTestId('sloGlobalSettingsRoundingSelect');
const queryRoundingCallout = () => screen.queryByTestId('sloSliRoundingSavedCallout');

const clickSave = async () => {
  await waitFor(() => expect(getSaveButton()).toBeEnabled());
  await userEvent.click(getSaveButton());
};

const setPeriod = async (value: string) => {
  await userEvent.clear(getPeriod());
  await userEvent.type(getPeriod(), value);
};

describe('GlobalSettingsForm', () => {
  const mockMutate = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    usePutGlobalSettingsMock.mockReturnValue({ mutate: mockMutate, isLoading: false });
  });

  it('shows the stored values', () => {
    renderForm(savedEnabled);

    expect(getSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(getPeriod()).toHaveValue(400);
    expect(getPeriod()).toBeEnabled();
    expect(screen.queryByTestId('sloGlobalSettingsOverrideCallout')).not.toBeInTheDocument();
  });

  it('disables the period field while retention is off', () => {
    renderForm(neverSaved);

    expect(getSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(getPeriod()).toBeDisabled();
  });

  it('locks the inputs while a save is in flight', () => {
    usePutGlobalSettingsMock.mockReturnValue({ mutate: mockMutate, isLoading: true });
    renderForm(savedEnabled);

    expect(getSwitch()).toBeDisabled();
    expect(getPeriod()).toBeDisabled();
    expect(getRoundingSelect()).toBeDisabled();
  });

  it('restores the stored period when disabling retention with an invalid period', async () => {
    renderForm(savedEnabled);

    await setPeriod('10');
    await userEvent.click(getSwitch());

    expect(getPeriod()).toHaveValue(400);
    await clickSave();

    expect(mockMutate).toHaveBeenCalledWith(
      { sliRetention: { enabled: false, periodDays: 400 } },
      expect.anything()
    );
  });

  it('stays editable with a callout showing the effective value when overridden in kibana.yml', async () => {
    renderForm(overriddenNeverSaved);

    const callout = screen.getByTestId('sloGlobalSettingsOverrideCallout');
    expect(callout).toHaveTextContent('xpack.slo.sliRetention');
    expect(callout).toHaveTextContent('takes precedence over these settings until it is removed');
    expect(callout).toHaveTextContent('Applied value: enabled, 200 days.');

    await userEvent.click(getSwitch());
    expect(getPeriod()).toBeEnabled();
    await waitFor(() => expect(getSaveButton()).toBeEnabled());
  });

  it('asks for confirmation before enabling retention', async () => {
    renderForm(neverSaved);

    await userEvent.click(getSwitch());
    await clickSave();

    const modal = await screen.findByTestId('sloSliRetentionConfirmModal');
    expect(modal).toHaveTextContent('older than 365 days');
    expect(mockMutate).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    expect(mockMutate).toHaveBeenCalledWith(
      { sliRetention: { enabled: true, periodDays: 365 } },
      expect.anything()
    );
    expect(screen.queryByTestId('sloSliRetentionConfirmModal')).not.toBeInTheDocument();
  });

  it('states that the kibana.yml value applies until removed when confirming under an override', async () => {
    renderForm(overriddenNeverSaved);

    await userEvent.click(getSwitch());
    await clickSave();

    expect(await screen.findByTestId('sloSliRetentionConfirmModal')).toHaveTextContent(
      'Once xpack.slo.sliRetention is removed from kibana.yml, SLI indices older than 365 days'
    );
  });

  it('does not save when the confirmation is cancelled', async () => {
    renderForm(neverSaved);

    await userEvent.click(getSwitch());
    await clickSave();
    await userEvent.click(await screen.findByTestId('confirmModalCancelButton'));

    expect(mockMutate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('sloSliRetentionConfirmModal')).not.toBeInTheDocument();
  });

  it('asks for confirmation before decreasing the period', async () => {
    renderForm(savedEnabled);

    await setPeriod('200');
    await clickSave();

    expect(await screen.findByTestId('sloSliRetentionConfirmModal')).toHaveTextContent(
      'older than 200 days'
    );
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('saves without confirmation when increasing the period', async () => {
    renderForm(savedEnabled);

    await setPeriod('500');
    await clickSave();

    await waitFor(() =>
      expect(mockMutate).toHaveBeenCalledWith(
        { sliRetention: { enabled: true, periodDays: 500 } },
        expect.anything()
      )
    );
    expect(screen.queryByTestId('sloSliRetentionConfirmModal')).not.toBeInTheDocument();
  });

  it('saves without confirmation when disabling retention', async () => {
    renderForm(savedEnabled);

    await userEvent.click(getSwitch());
    await clickSave();

    await waitFor(() =>
      expect(mockMutate).toHaveBeenCalledWith(
        { sliRetention: { enabled: false, periodDays: 400 } },
        expect.anything()
      )
    );
    expect(screen.queryByTestId('sloSliRetentionConfirmModal')).not.toBeInTheDocument();
  });

  describe('SLI index rounding', () => {
    const mutateAndSucceed = () =>
      mockMutate.mockImplementation((_body, options?: { onSuccess?: () => void }) =>
        options?.onSuccess?.()
      );

    it('shows the default rounding with a hint', () => {
      renderForm(neverSaved);

      expect(getRoundingSelect()).toHaveValue('monthly');
      expect(screen.getByText(/Default rounding/)).toBeInTheDocument();
    });

    it('shows the saved rounding without the default hint', () => {
      renderForm(savedWeeklyPending);

      expect(getRoundingSelect()).toHaveValue('weekly');
      expect(screen.queryByText(/Default rounding/)).not.toBeInTheDocument();
    });

    it('saves a rounding-only change without the retention confirmation', async () => {
      renderForm(savedEnabled);

      await userEvent.selectOptions(getRoundingSelect(), 'daily');
      await clickSave();

      expect(mockMutate).toHaveBeenCalledWith(
        { sliIndexRounding: { rounding: 'daily' } },
        expect.anything()
      );
      expect(screen.queryByTestId('sloSliRetentionConfirmModal')).not.toBeInTheDocument();
    });

    it('saves both blocks after the retention confirmation when both changed', async () => {
      renderForm(savedEnabled);

      await setPeriod('200');
      await userEvent.selectOptions(getRoundingSelect(), 'weekly');
      await clickSave();
      expect(mockMutate).not.toHaveBeenCalled();

      await userEvent.click(await screen.findByTestId('confirmModalConfirmButton'));

      expect(mockMutate).toHaveBeenCalledWith(
        {
          sliRetention: { enabled: true, periodDays: 200 },
          sliIndexRounding: { rounding: 'weekly' },
        },
        expect.anything()
      );
    });

    it('explains when a saved rounding applies and refreshes the schedule on request', async () => {
      mutateAndSucceed();
      renderForm(savedEnabled);

      await userEvent.selectOptions(getRoundingSelect(), 'weekly');
      await clickSave();

      const callout = await screen.findByTestId('sloSliRoundingSavedCallout');
      expect(callout).toHaveTextContent('applies from the next UTC day');

      await userEvent.click(screen.getByTestId('sloSliRoundingRefreshButton'));
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it('states the start of the scheduled segment when the saved rounding replaces it', async () => {
      mutateAndSucceed();
      renderForm(savedWeeklyPending);

      await userEvent.selectOptions(getRoundingSelect(), 'daily');
      await clickSave();

      expect(await screen.findByTestId('sloSliRoundingSavedCallout')).toHaveTextContent(
        'The daily rounding applies from January 1, 2999 (UTC)'
      );
    });

    it('hides the callout once the schedule ends with the saved rounding', async () => {
      mutateAndSucceed();
      const { rerender } = renderForm(savedEnabled);

      await userEvent.selectOptions(getRoundingSelect(), 'weekly');
      await clickSave();
      expect(await screen.findByTestId('sloSliRoundingSavedCallout')).toBeInTheDocument();

      rerender(
        <GlobalSettingsForm
          settings={savedWeeklyPending}
          onRefresh={mockRefresh}
          isRefreshing={false}
        />
      );

      await waitFor(() => expect(queryRoundingCallout()).not.toBeInTheDocument());
    });

    it('shows no rounding callout after a retention-only save', async () => {
      mutateAndSucceed();
      renderForm(savedEnabled);

      await setPeriod('500');
      await clickSave();

      await waitFor(() => expect(mockMutate).toHaveBeenCalled());
      expect(queryRoundingCallout()).not.toBeInTheDocument();
    });

    it('shows the rounding schedule', () => {
      renderForm(savedWeeklyPending);

      expect(screen.getByTestId('sloSliRoundingScheduleTable')).toBeInTheDocument();
      expect(screen.getByTestId('sloSliRoundingSegmentScheduled')).toBeInTheDocument();
    });

    it('shows an empty schedule state when the schedule was not created yet', () => {
      renderForm(neverSaved);

      expect(screen.getByTestId('sloSliRoundingScheduleEmpty')).toBeInTheDocument();
    });
  });

  it.each(['179', '3651', '200.5'])('rejects a period of %s days', async (value) => {
    renderForm(savedEnabled);

    await setPeriod(value);

    await waitFor(() => expect(getSaveButton()).toBeDisabled());
    expect(getPeriod()).toBeInvalid();
  });
});
