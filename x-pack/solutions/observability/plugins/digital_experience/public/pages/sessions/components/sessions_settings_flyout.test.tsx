/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { SessionsSettingsResponse } from '../../../../common/sessions';
import { SessionsSettingsFlyout, frequencyLabel } from './sessions_settings_flyout';

type TurnOff = NonNullable<ComponentProps<typeof SessionsSettingsFlyout>['turnOff']>;

const mockFetch = jest.fn();
// One client for every render, as the real hook memoizes it.
const mockApiClient = { fetch: (...args: unknown[]) => mockFetch(...args) };
jest.mock('../../../hooks/use_api_client', () => ({ useApiClient: () => mockApiClient }));

const GET_ENDPOINT = 'GET /internal/digital_experience/sessions/settings';
const PUT_ENDPOINT = 'PUT /internal/digital_experience/sessions/settings';

const DEFAULTS = { frequency: '1m', concurrency: 2, retention: { enabled: false, periodDays: 30 } };

const loaded = (
  settings: Partial<SessionsSettingsResponse['settings']> = {},
  defaults = DEFAULTS
): SessionsSettingsResponse => ({ settings: { ...defaults, ...settings }, defaults });

/** Answers the settings read with `response`, and a save with what it saved over `response`. */
const respondWith = (response: SessionsSettingsResponse | Error) =>
  mockFetch.mockImplementation(
    async (endpoint: string, options?: { params?: { body?: Record<string, unknown> } }) => {
      if (response instanceof Error) {
        throw response;
      }
      if (endpoint === PUT_ENDPOINT) {
        return loaded(options?.params?.body ?? {}, response.defaults);
      }
      return response;
    }
  );

const renderFlyout = ({ turnOff }: { turnOff?: TurnOff } = {}) => {
  const onClose = jest.fn();
  const onSaved = jest.fn();
  render(<SessionsSettingsFlyout turnOff={turnOff} onClose={onClose} onSaved={onSaved} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });
  return { onClose, onSaved };
};

const frequencySelect = () =>
  screen.findByTestId<HTMLSelectElement>('digitalExperienceSessionsSettingsFrequency');
const concurrencySelect = () =>
  screen.getByTestId<HTMLSelectElement>('digitalExperienceSessionsSettingsConcurrency');
const optionLabels = (select: HTMLSelectElement) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);
const retentionSwitch = () =>
  screen.getByTestId('digitalExperienceSessionsSettingsRetentionEnabled');
const fingerprintSwitch = () =>
  screen.getByTestId('digitalExperienceSessionsSettingsFingerprintIngest');
const retentionDays = () => screen.queryByTestId('digitalExperienceSessionsSettingsRetentionDays');
const saveButton = () => screen.getByTestId('digitalExperienceSessionsSettingsSave');

/** As Kibana's HTTP client fails: the status text as the message, the route's in the body. */
const forbidden = (message: string) =>
  Object.assign(new Error('Forbidden'), { body: { statusCode: 403, message } });

beforeEach(() => {
  mockFetch.mockReset();
});

describe('frequencyLabel', () => {
  it.each([
    ['30s', 'Every 30 seconds'],
    ['1s', 'Every second'],
    ['1m', 'Every minute'],
    ['90s', 'Every 90 seconds'],
    ['120s', 'Every 2 minutes'],
    ['15m', 'Every 15 minutes'],
    ['60m', 'Every hour'],
  ])('labels %s as %s', (frequency, label) => {
    expect(frequencyLabel(frequency)).toBe(label);
  });
});

describe('SessionsSettingsFlyout', () => {
  it('shows the settings the task runs with, marking the configured ones as defaults', async () => {
    respondWith(loaded({ frequency: '5m' }));
    renderFlyout();

    const frequency = await frequencySelect();
    expect(frequency.value).toBe('5m');
    expect(optionLabels(frequency)).toEqual([
      'Every 30 seconds',
      'Every minute (default)',
      'Every 2 minutes',
      'Every 5 minutes',
      'Every 15 minutes',
      'Every hour',
    ]);
    expect(concurrencySelect().value).toBe('2');
    expect(optionLabels(concurrencySelect())).toEqual([
      '1 query at a time',
      '2 queries at a time (default)',
      '3 queries at a time',
      '4 queries at a time',
    ]);
    const flyout = screen.getByTestId('digitalExperienceSessionsSettingsFlyout');
    expect(flyout).toHaveTextContent('Applies to every space');
    expect(flyout).toHaveTextContent(
      'Frequency, concurrency, and retention override the defaults from the Kibana configuration (xpack.digital_experience.sessions).'
    );
    expect(mockFetch).toHaveBeenCalledWith(GET_ENDPOINT, { signal: expect.any(AbortSignal) });
  });

  it('offers configured and saved frequencies that are not among the usual ones, once per duration', async () => {
    respondWith(
      loaded(
        { frequency: '90s' },
        { frequency: '60s', concurrency: 2, retention: { enabled: false, periodDays: 30 } }
      )
    );
    renderFlyout();

    const frequency = await frequencySelect();
    expect(frequency.value).toBe('90s');
    expect(optionLabels(frequency)).toEqual([
      'Every 30 seconds',
      'Every minute (default)',
      'Every 90 seconds',
      'Every 2 minutes',
      'Every 5 minutes',
      'Every 15 minutes',
      'Every hour',
    ]);
  });

  it('saves the changed settings, leaving out the ones that match the defaults', async () => {
    respondWith(loaded({ frequency: '5m' }));
    const { onSaved } = renderFlyout();

    const frequency = await frequencySelect();
    // Nothing changed yet.
    expect(saveButton()).toBeDisabled();
    fireEvent.change(frequency, { target: { value: '1m' } });
    fireEvent.change(concurrencySelect(), { target: { value: '4' } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(loaded({ concurrency: 4 })));
    expect(mockFetch).toHaveBeenCalledWith(PUT_ENDPOINT, {
      params: { body: { concurrency: 4 } },
    });
  });

  it.each([false, true])(
    'changes ingest fingerprinting from %s without losing summary overrides',
    async (fingerprintIngest) => {
      const overrides = {
        frequency: '5m',
        concurrency: 3,
        retention: { enabled: true, periodDays: 60 },
      };
      const initial = { ...loaded(overrides), fingerprintIngest };
      const saved = { ...initial, fingerprintIngest: !fingerprintIngest };
      mockFetch.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
      const { onSaved } = renderFlyout();

      await frequencySelect();
      const toggle = fingerprintSwitch();
      expect(screen.getByText('Fingerprint JavaScript errors at ingest')).toBeInTheDocument();
      expect(toggle).toHaveAttribute('aria-checked', String(fingerprintIngest));
      expect(saveButton()).toBeDisabled();
      const flyout = screen.getByTestId('digitalExperienceSessionsSettingsFlyout');
      expect(flyout).toHaveTextContent('logs@custom');
      expect(flyout).toHaveTextContent('new browser errors in all spaces');
      expect(flyout).toHaveTextContent('at query time');

      fireEvent.click(toggle);
      expect(saveButton()).toBeEnabled();
      fireEvent.click(saveButton());

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
      expect(mockFetch).toHaveBeenCalledWith(PUT_ENDPOINT, {
        params: { body: { ...overrides, fingerprintIngest: !fingerprintIngest } },
      });
    }
  );

  it('leaves ingest fingerprinting alone when restoring summary defaults', async () => {
    const saved = { ...loaded(), fingerprintIngest: true };
    mockFetch
      .mockResolvedValueOnce({ ...loaded({ frequency: '5m' }), fingerprintIngest: true })
      .mockResolvedValueOnce(saved);
    const { onSaved } = renderFlyout();

    await frequencySelect();
    fireEvent.click(fingerprintSwitch());
    fireEvent.click(fingerprintSwitch());
    expect(saveButton()).toBeDisabled();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettingsUseDefaults'));
    expect(fingerprintSwitch()).toBeChecked();
    fireEvent.click(saveButton());

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(mockFetch.mock.lastCall).toStrictEqual([PUT_ENDPOINT, { params: { body: {} } }]);
  });

  it('disables unavailable ingest fingerprinting and omits it when saving summary changes', async () => {
    respondWith(loaded());
    const { onSaved } = renderFlyout();

    const frequency = await frequencySelect();
    expect(fingerprintSwitch()).toBeDisabled();
    expect(screen.getByText(/existing versioned/)).toHaveTextContent('logs@custom');
    expect(screen.getByText(/existing versioned/)).toHaveTextContent('manage_pipeline');
    expect(saveButton()).toBeDisabled();
    fireEvent.change(frequency, { target: { value: '5m' } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(loaded({ frequency: '5m' })));
    expect(mockFetch.mock.lastCall).toStrictEqual([
      PUT_ENDPOINT,
      { params: { body: { frequency: '5m' } } },
    ]);
  });

  it('asks for a period only once deleting old sessions is turned on, and saves both', async () => {
    respondWith(loaded());
    const { onSaved } = renderFlyout();

    await frequencySelect();
    expect(retentionSwitch()).not.toBeChecked();
    expect(retentionDays()).toBeNull();

    fireEvent.click(retentionSwitch());
    expect(retentionDays()).toHaveValue(30);
    fireEvent.change(retentionDays()!, { target: { value: '90' } });
    fireEvent.click(saveButton());

    const retention = { enabled: true, periodDays: 90 };
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(loaded({ retention })));
    expect(mockFetch).toHaveBeenCalledWith(PUT_ENDPOINT, { params: { body: { retention } } });
  });

  it('refuses a period that is not a whole number of days in range, before the route does', async () => {
    respondWith(loaded());
    renderFlyout();

    await frequencySelect();
    fireEvent.click(retentionSwitch());
    fireEvent.change(retentionDays()!, { target: { value: '' } });

    expect(screen.getByText('Enter a whole number of days between 1 and 365.')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();

    fireEvent.change(retentionDays()!, { target: { value: '400' } });
    expect(saveButton()).toBeDisabled();

    fireEvent.change(retentionDays()!, { target: { value: '90' } });
    expect(saveButton()).toBeEnabled();
  });

  // The field is not shown while it is off, so nothing the user can see has changed.
  it('has nothing to save when a period was typed and deleting old sessions turned off again', async () => {
    respondWith(loaded());
    const { onSaved } = renderFlyout();

    await frequencySelect();
    fireEvent.click(retentionSwitch());
    fireEvent.change(retentionDays()!, { target: { value: '60' } });
    expect(saveButton()).toBeEnabled();

    fireEvent.click(retentionSwitch());

    expect(retentionDays()).toBeNull();
    expect(saveButton()).toBeDisabled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  // The field is gone once it is off, so a period half-typed would leave nothing to correct.
  it('puts the period in force back when deleting old sessions is turned off half-way', async () => {
    const retention = { enabled: true, periodDays: 60 };
    respondWith(loaded({ retention }));
    renderFlyout();

    await frequencySelect();
    fireEvent.change(retentionDays()!, { target: { value: '' } });
    expect(saveButton()).toBeDisabled();

    fireEvent.click(retentionSwitch());

    expect(retentionDays()).toBeNull();
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());

    // Back to what kibana.yml says, which is off, so nothing of retention is saved.
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(PUT_ENDPOINT, { params: { body: {} } })
    );
  });

  // The route turns a period out of range down whether or not it deletes, so leaving one behind
  // would make turning deletion off the one thing that could not be saved.
  it('puts it back when the period typed is out of range, not only when it is empty', async () => {
    const defaults = { ...DEFAULTS, retention: { enabled: true, periodDays: 30 } };
    respondWith(loaded({ retention: { enabled: true, periodDays: 60 } }, defaults));
    renderFlyout();

    await frequencySelect();
    fireEvent.change(retentionDays()!, { target: { value: '400' } });
    expect(saveButton()).toBeDisabled();

    fireEvent.click(retentionSwitch());
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(PUT_ENDPOINT, {
        params: { body: { retention: { enabled: false, periodDays: 60 } } },
      })
    );
  });

  it('goes back to the default settings', async () => {
    respondWith(loaded({ frequency: '15m', concurrency: 6 }));
    const { onSaved } = renderFlyout();

    await frequencySelect();
    expect(screen.getByTestId('digitalExperienceSessionsSettingsUseDefaults')).toHaveTextContent(
      'Use default settings'
    );
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettingsUseDefaults'));

    expect((await frequencySelect()).value).toBe('1m');
    expect(concurrencySelect().value).toBe('2');
    expect(screen.getByTestId('digitalExperienceSessionsSettingsUseDefaults')).toBeDisabled();
    fireEvent.click(saveButton());

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(loaded()));
    expect(mockFetch).toHaveBeenCalledWith(PUT_ENDPOINT, { params: { body: {} } });
  });

  it('keeps the flyout open with the error when saving fails', async () => {
    respondWith(loaded());
    mockFetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === PUT_ENDPOINT) {
        throw forbidden('Unable to create digital-experience-sessions-settings');
      }
      return loaded();
    });
    const { onSaved } = renderFlyout();

    fireEvent.change(await frequencySelect(), { target: { value: '5m' } });
    fireEvent.click(saveButton());

    expect(
      await screen.findByTestId('digitalExperienceSessionsSettingsSaveError')
    ).toHaveTextContent('Unable to create digital-experience-sessions-settings');
    expect(onSaved).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();
  });

  it('shows a failed read with a retry', async () => {
    respondWith(forbidden('Forbidden'));
    renderFlyout();

    expect(await screen.findByTestId('digitalExperienceSessionsSettingsError')).toHaveTextContent(
      'Could not load the settings'
    );
    respondWith(loaded());
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettingsRetry'));

    expect((await frequencySelect()).value).toBe('1m');
  });

  it('turns sessions off after confirming, apart from the settings', async () => {
    const onDisable = jest.fn(async () => {});
    respondWith(loaded());
    const { onSaved } = renderFlyout({
      turnOff: { onDisable, disabling: false, disableError: undefined },
    });

    await frequencySelect();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsTurnOff'));
    expect(onDisable).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsTurnOffConfirm'));

    expect(onDisable).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalledWith(PUT_ENDPOINT, expect.anything());
  });

  it('shows why turning sessions off failed in its confirmation', async () => {
    respondWith(loaded());
    renderFlyout({
      turnOff: {
        onDisable: jest.fn(async () => {}),
        disabling: false,
        disableError: forbidden('Turning sessions off requires the privilege in all spaces'),
      },
    });

    await frequencySelect();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsTurnOff'));

    expect(screen.getByTestId('digitalExperienceSessionsTurnOffError')).toHaveTextContent(
      'Turning sessions off requires the privilege in all spaces'
    );
  });

  it('does not offer turning sessions off without it, as while they are off', async () => {
    respondWith(loaded());
    renderFlyout();

    await frequencySelect();
    expect(screen.queryByTestId('digitalExperienceSessionsTurnOff')).not.toBeInTheDocument();
  });

  it('closes without saving a change to ingest fingerprinting', async () => {
    mockFetch.mockResolvedValueOnce({ ...loaded(), fingerprintIngest: false });
    const { onClose, onSaved } = renderFlyout();

    await frequencySelect();
    fireEvent.click(fingerprintSwitch());
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettingsCancel'));

    expect(onClose).toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalledWith(PUT_ENDPOINT, expect.anything());
  });
});
