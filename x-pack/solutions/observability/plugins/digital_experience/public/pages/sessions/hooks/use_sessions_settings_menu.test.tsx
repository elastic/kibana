/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { I18nProvider } from '@kbn/i18n-react';
import type { SessionsStatus } from '../../../../common/sessions';
import {
  SessionsStatusProvider,
  useSessionsStatus,
} from '../../../application/sessions_status_provider';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useSessionsSettingsMenu } from './use_sessions_settings_menu';

jest.mock('../../../hooks/use_kibana_services');

const mockFetch = jest.fn();
jest.mock('@kbn/server-route-repository-client', () => ({
  createRepositoryClient: jest.fn(() => ({ fetch: (...args: unknown[]) => mockFetch(...args) })),
}));

const STATUS_ENDPOINT = 'GET /internal/digital_experience/sessions/status';
const DISABLE_ENDPOINT = 'POST /internal/digital_experience/sessions/disable';
const SETTINGS_ENDPOINT = 'GET /internal/digital_experience/sessions/settings';
const SAVE_SETTINGS_ENDPOINT = 'PUT /internal/digital_experience/sessions/settings';

const status = (overrides: Partial<SessionsStatus> = {}): SessionsStatus => ({
  installed: true,
  disabled: false,
  health: 'healthy',
  installedVersion: 1,
  currentVersion: 1,
  rebuilding: false,
  apiKeyInvalid: false,
  lagSeconds: 30,
  summarizedUntil: '2026-10-20T10:05:00.000Z',
  summarizedFrom: null,
  lastRunAt: '2026-10-20T10:06:00.000Z',
  lastSuccessAt: '2026-10-20T10:06:00.000Z',
  lastWriteAt: null,
  lastError: null,
  retentionError: null,
  enabledBy: 'elastic',
  retentionDays: 30,
  canEnable: false,
  autoEnable: false,
  canManage: true,
  setUpBlocker: null,
  ...overrides,
});

const turnedOff = () => status({ disabled: true, health: 'disabled' });

const respondWith = (sessionsStatus: SessionsStatus) =>
  mockFetch.mockImplementation(async (endpoint: string) => {
    if (endpoint === STATUS_ENDPOINT) {
      return sessionsStatus;
    }
    if (endpoint === DISABLE_ENDPOINT) {
      return turnedOff();
    }
    if (endpoint === SETTINGS_ENDPOINT || endpoint === SAVE_SETTINGS_ENDPOINT) {
      const defaults = {
        frequency: '1m',
        concurrency: 2,
        retention: { enabled: false, periodDays: 30 },
      };
      return { settings: { ...defaults, frequency: '5m' }, defaults };
    }
    throw new Error(`Unexpected ${endpoint}`);
  });

const fetchesOf = (endpoint: string) =>
  mockFetch.mock.calls.filter(([calledEndpoint]) => calledEndpoint === endpoint);

/** The page's header with the menu item, a callout's button and the flyout, as a page uses them. */
function SettingsHarness({ enabled }: { enabled: boolean }) {
  const { menuItem, openSettings, flyout } = useSessionsSettingsMenu({ enabled });
  // Reads the status without asking for it.
  const { status: loadedStatus } = useSessionsStatus({ enabled: false });
  return (
    <>
      {loadedStatus && <span data-test-subj="statusLoaded" />}
      <AppHeader title="shop" menu={menuItem ? { items: [menuItem] } : undefined} />
      {menuItem && <span data-test-subj="hasMenuItem" />}
      {openSettings && (
        <button type="button" data-test-subj="calloutSettings" onClick={openSettings}>
          Change settings
        </button>
      )}
      {flyout}
    </>
  );
}

const mockAddSuccess = jest.fn();

const renderMenu = ({ enabled = true }: { enabled?: boolean } = {}) => {
  jest.mocked(useKibanaServices).mockReturnValue({
    http: {},
    notifications: { toasts: { addSuccess: mockAddSuccess } },
  } as unknown as ReturnType<typeof useKibanaServices>);
  render(
    <SessionsStatusProvider>
      <SettingsHarness enabled={enabled} />
    </SessionsStatusProvider>,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>
            <MockAppHeaderProvider>{children}</MockAppHeaderProvider>
          </EuiProvider>
        </I18nProvider>
      ),
    }
  );
};

const openFromMenu = async () => {
  await screen.findByTestId('calloutSettings');
  await openAppMenuOverflow();
  fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettings'));
  return screen.findByTestId('digitalExperienceSessionsSettingsFlyout');
};

const flyoutClosed = () =>
  waitFor(() =>
    expect(screen.queryByTestId('digitalExperienceSessionsSettingsFlyout')).not.toBeInTheDocument()
  );

beforeEach(() => {
  jest.clearAllMocks();
});

describe('useSessionsSettingsMenu', () => {
  it('offers the settings from the header menu, as they serve every application', async () => {
    respondWith(status());
    renderMenu();

    await screen.findByTestId('calloutSettings');
    await openAppMenuOverflow();
    expect(screen.getByTestId('digitalExperienceSessionsSettings')).toHaveTextContent(
      'Sessions settings'
    );
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettings'));

    expect(await screen.findByTestId('digitalExperienceSessionsSettingsFlyout')).toHaveTextContent(
      'Session summaries settings'
    );
  });

  it.each([
    ['users who do not manage sessions in every space', status({ canManage: false })],
    [
      'sessions that are not set up',
      status({ installed: false, health: 'missing', installedVersion: null }),
    ],
  ])('offers nothing to %s', async (_, sessionsStatus) => {
    respondWith(sessionsStatus);
    renderMenu();

    await screen.findByTestId('statusLoaded');
    expect(screen.queryByTestId('hasMenuItem')).not.toBeInTheDocument();
    expect(screen.queryByTestId('calloutSettings')).not.toBeInTheDocument();
  });

  it('offers nothing, and checks no status, while not enabled', async () => {
    respondWith(status());
    renderMenu({ enabled: false });

    expect(screen.queryByTestId('hasMenuItem')).not.toBeInTheDocument();
    expect(screen.queryByTestId('calloutSettings')).not.toBeInTheDocument();
    expect(fetchesOf(STATUS_ENDPOINT)).toHaveLength(0);
  });

  it('saves the settings, then checks the status again', async () => {
    respondWith(status());
    renderMenu();

    fireEvent.click(await screen.findByTestId('calloutSettings'));
    const frequency = await screen.findByTestId<HTMLSelectElement>(
      'digitalExperienceSessionsSettingsFrequency'
    );
    fireEvent.change(frequency, { target: { value: '15m' } });
    const statusChecks = fetchesOf(STATUS_ENDPOINT).length;
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsSettingsSave'));

    await flyoutClosed();
    expect(mockFetch).toHaveBeenCalledWith(SAVE_SETTINGS_ENDPOINT, {
      params: { body: { frequency: '15m' } },
    });
    expect(mockAddSuccess).toHaveBeenCalledWith('Session summaries settings saved');
    await waitFor(() => expect(fetchesOf(STATUS_ENDPOINT).length).toBeGreaterThan(statusChecks));
  });

  it('turns sessions off after confirming, then closes', async () => {
    respondWith(status());
    renderMenu();

    await openFromMenu();
    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsTurnOff'));
    expect(screen.getByTestId('digitalExperienceSessionsTurnOffModal')).toHaveTextContent(
      'The sessions built so far are kept'
    );
    expect(fetchesOf(DISABLE_ENDPOINT)).toHaveLength(0);
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsTurnOffConfirm'));

    await flyoutClosed();
    expect(fetchesOf(DISABLE_ENDPOINT)).toEqual([[DISABLE_ENDPOINT, {}]]);
    expect(screen.queryByTestId('digitalExperienceSessionsTurnOffModal')).not.toBeInTheDocument();
  });

  it('keeps sessions on when the manager cancels', async () => {
    respondWith(status());
    renderMenu();

    await openFromMenu();
    fireEvent.click(await screen.findByTestId('digitalExperienceSessionsTurnOff'));
    fireEvent.click(screen.getByTestId('digitalExperienceSessionsTurnOffCancel'));

    expect(screen.queryByTestId('digitalExperienceSessionsTurnOffModal')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceSessionsSettingsFlyout')).toBeInTheDocument();
    expect(fetchesOf(DISABLE_ENDPOINT)).toHaveLength(0);
  });

  it('still offers the settings while sessions are off, without turning them off', async () => {
    respondWith(turnedOff());
    renderMenu();

    await openFromMenu();
    await screen.findByTestId('digitalExperienceSessionsSettingsFrequency');
    expect(screen.queryByTestId('digitalExperienceSessionsTurnOff')).not.toBeInTheDocument();
  });
});
