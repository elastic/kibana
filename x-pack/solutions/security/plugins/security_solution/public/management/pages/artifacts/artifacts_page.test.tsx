/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { RenderResult } from '@testing-library/react';
import { act, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import type {
  EndpointPrivileges,
  ListPageRouteState,
} from '@kbn/security-solution-endpoint-common';
import {
  APP_UI_ID,
  BLOCKLIST_PATH,
  CUSTOM_YARA_SIGNATURES_PATH,
  ENDPOINT_EXCEPTIONS_PATH,
  EVENT_FILTERS_PATH,
  HOST_ISOLATION_EXCEPTIONS_PATH,
  TRUSTED_APPS_PATH,
} from '../../../../common/constants';
import type { AppContextTestRender } from '../../../common/mock/endpoint';
import { createAppRootMockRenderer } from '../../../common/mock/endpoint';
import { useUserPrivileges } from '../../../common/components/user_privileges';

import { ArtifactsPage } from './artifacts_page';
import {
  BLOCKLIST_TAB,
  CUSTOM_YARA_SIGNATURES_TAB,
  ENDPOINT_EXCEPTIONS_TAB,
  EVENT_FILTERS_TAB,
  HOST_ISOLATION_EXCEPTIONS_TAB,
  TRUSTED_APPS_TAB,
  TRUSTED_DEVICES_TAB,
} from '../../common/translations';
import { useHostIsolationExceptionsAccess } from '../../hooks/artifacts/use_host_isolation_exceptions_access';
import { mockAnchorClickNavigation } from '../../common/mock/mock_anchor_click_navigation';

jest.mock('../../../common/components/user_privileges');
const mockUseUserPrivileges = useUserPrivileges as jest.Mock;

jest.mock('../../hooks/artifacts/use_host_isolation_exceptions_access');
const mockUseHostIsolationExceptionsAccess =
  useHostIsolationExceptionsAccess as jest.MockedFunction<typeof useHostIsolationExceptionsAccess>;

jest.mock('../endpoint_exceptions/view/endpoint_exceptions', () => ({
  EndpointExceptions: () => (
    <div data-test-subj="artifacts-stub-endpointExceptions">{'endpoint-exceptions'}</div>
  ),
}));

jest.mock('../trusted_apps/view/trusted_apps_list', () => ({
  TrustedAppsList: () => <div data-test-subj="artifacts-stub-trustedApps">{'trusted-apps'}</div>,
}));

jest.mock('../trusted_devices/view/trusted_devices_list', () => ({
  TrustedDevicesList: () => (
    <div data-test-subj="artifacts-stub-trustedDevices">{'trusted-devices'}</div>
  ),
}));

jest.mock('../event_filters/view/event_filters_list', () => ({
  EventFiltersList: () => <div data-test-subj="artifacts-stub-eventFilters">{'event-filters'}</div>,
}));

jest.mock('../host_isolation_exceptions/view/host_isolation_exceptions_list', () => ({
  HostIsolationExceptionsList: () => (
    <div data-test-subj="artifacts-stub-hostIsolationExceptions">{'host-isolation'}</div>
  ),
}));

jest.mock('../blocklist/view/blocklist', () => ({
  Blocklist: () => <div data-test-subj="artifacts-stub-blocklist">{'blocklist'}</div>,
}));

jest.mock('../custom_yara_signatures/view/custom_yara_signatures_list', () => ({
  CustomYaraSignaturesList: () => (
    <div data-test-subj="artifacts-stub-customYaraSignatures">{'custom-yara-signatures'}</div>
  ),
}));

const fullArtifactReadPrivileges: Partial<EndpointPrivileges> = {
  canReadEndpointExceptions: true,
  canReadTrustedApplications: true,
  canReadTrustedDevices: true,
  canReadEventFilters: true,
  canReadHostIsolationExceptions: true,
  canAccessHostIsolationExceptions: true,
  canReadBlocklist: true,
  canReadCustomYaraSignatures: true,
};

describe('ArtifactsPage', () => {
  let mockedContext: AppContextTestRender;
  let history: AppContextTestRender['history'];
  let renderResult: RenderResult;
  let stopMockingAnchorClicks: () => void;

  beforeEach(() => {
    mockedContext = createAppRootMockRenderer();
    ({ history } = mockedContext);
    // AppHeader tabs navigate via a plain `href` (no `onClick`/`preventDefault`, by API
    // design — real Kibana intercepts the click globally via Core's `GlobalRedirectAppLink`).
    // That global interceptor isn't part of this plugin's test harness, so clicking a tab
    // in jsdom does nothing without this.
    stopMockingAnchorClicks = mockAnchorClickNavigation(mockedContext.coreStart);
    mockedContext.setExperimentalFlag({
      endpointExceptionsMovedUnderManagement: true,
      trustedDevices: true,
      customYaraSignaturesEnabled: true,
    });
    mockUseUserPrivileges.mockReturnValue({
      endpointPrivileges: fullArtifactReadPrivileges,
    });
    mockUseHostIsolationExceptionsAccess.mockReturnValue({
      hasAccessToHostIsolationExceptions: true,
      isHostIsolationExceptionsAccessLoading: false,
    });
  });

  afterEach(() => {
    mockUseUserPrivileges.mockReset();
    mockUseHostIsolationExceptionsAccess.mockReset();
    stopMockingAnchorClicks();
  });

  const renderArtifactsAtPath = (path: string) => {
    act(() => {
      history.push(path);
    });
    return mockedContext.render(<ArtifactsPage />);
  };

  it('renders a single Artifacts page with the default tab matching the URL (trusted apps)', async () => {
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifactsPage')).toBeInTheDocument();
    });

    const tabs = renderResult.getByRole('tablist');
    const selectedTab = within(tabs).getByRole('tab', { selected: true });
    expect(selectedTab).toHaveTextContent(TRUSTED_APPS_TAB);
    expect(renderResult.getByTestId('artifacts-stub-trustedApps')).toBeInTheDocument();
  });

  it('shows all artifact tabs when privileges and feature flags allow', async () => {
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByRole('tablist')).toBeInTheDocument();
    });

    const tabs = renderResult.getByRole('tablist');
    expect(within(tabs).getByRole('tab', { name: ENDPOINT_EXCEPTIONS_TAB })).toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: TRUSTED_APPS_TAB })).toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: TRUSTED_DEVICES_TAB })).toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: EVENT_FILTERS_TAB })).toBeInTheDocument();
    expect(
      within(tabs).getByRole('tab', { name: HOST_ISOLATION_EXCEPTIONS_TAB })
    ).toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: BLOCKLIST_TAB })).toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: CUSTOM_YARA_SIGNATURES_TAB })).toBeInTheDocument();
  });

  it('deep link opens the correct tab and content (event filters)', async () => {
    renderResult = renderArtifactsAtPath(EVENT_FILTERS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-eventFilters')).toBeInTheDocument();
    });

    const tabs = renderResult.getByRole('tablist');
    expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent(EVENT_FILTERS_TAB);
    expect(history.location.pathname).toBe(EVENT_FILTERS_PATH);
  });

  it('deep link opens blocklist tab from URL', async () => {
    renderResult = renderArtifactsAtPath(BLOCKLIST_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-blocklist')).toBeInTheDocument();
    });

    expect(history.location.pathname).toBe(BLOCKLIST_PATH);
  });

  it('deep link opens custom YARA signatures tab from URL', async () => {
    renderResult = renderArtifactsAtPath(CUSTOM_YARA_SIGNATURES_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-customYaraSignatures')).toBeInTheDocument();
    });

    expect(history.location.pathname).toBe(CUSTOM_YARA_SIGNATURES_PATH);
    const tabs = renderResult.getByRole('tablist');
    expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent(
      CUSTOM_YARA_SIGNATURES_TAB
    );
  });

  it('switches tabs and updates URL and content when a tab is clicked', async () => {
    const user = userEvent.setup();
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-trustedApps')).toBeInTheDocument();
    });

    await user.click(
      within(renderResult.getByRole('tablist')).getByRole('tab', { name: BLOCKLIST_TAB })
    );

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-blocklist')).toBeInTheDocument();
    });
    expect(history.location.pathname).toBe(BLOCKLIST_PATH);
    expect(renderResult.queryByTestId('artifacts-stub-trustedApps')).not.toBeInTheDocument();
  });

  it('supports browser back and forward between artifact tabs', async () => {
    const user = userEvent.setup();
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-trustedApps')).toBeInTheDocument();
    });

    await user.click(
      within(renderResult.getByRole('tablist')).getByRole('tab', { name: ENDPOINT_EXCEPTIONS_TAB })
    );

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-endpointExceptions')).toBeInTheDocument();
    });
    expect(history.location.pathname).toBe(ENDPOINT_EXCEPTIONS_PATH);

    act(() => {
      history.goBack();
    });

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-trustedApps')).toBeInTheDocument();
    });
    expect(history.location.pathname).toBe(TRUSTED_APPS_PATH);

    act(() => {
      history.goForward();
    });

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-endpointExceptions')).toBeInTheDocument();
    });
    expect(history.location.pathname).toBe(ENDPOINT_EXCEPTIONS_PATH);
  });

  it('hides Endpoint exceptions tab when endpointExceptionsMovedUnderManagement is off', async () => {
    mockedContext.setExperimentalFlag({
      endpointExceptionsMovedUnderManagement: false,
      trustedDevices: true,
      customYaraSignaturesEnabled: true,
    });
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByRole('tablist')).toBeInTheDocument();
    });

    const tabs = renderResult.getByRole('tablist');
    expect(
      within(tabs).queryByRole('tab', { name: ENDPOINT_EXCEPTIONS_TAB })
    ).not.toBeInTheDocument();
  });

  it('hides Trusted devices tab when trustedDevices feature is off', async () => {
    mockedContext.setExperimentalFlag({
      endpointExceptionsMovedUnderManagement: true,
      trustedDevices: false,
      customYaraSignaturesEnabled: true,
    });
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByRole('tablist')).toBeInTheDocument();
    });

    const tabs = renderResult.getByRole('tablist');
    expect(within(tabs).queryByRole('tab', { name: TRUSTED_DEVICES_TAB })).not.toBeInTheDocument();
  });

  it('hides Custom YARA signatures tab when customYaraSignaturesEnabled is off', async () => {
    mockedContext.setExperimentalFlag({
      endpointExceptionsMovedUnderManagement: true,
      trustedDevices: true,
      customYaraSignaturesEnabled: false,
    });
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByRole('tablist')).toBeInTheDocument();
    });

    const tabs = renderResult.getByRole('tablist');
    expect(
      within(tabs).queryByRole('tab', { name: CUSTOM_YARA_SIGNATURES_TAB })
    ).not.toBeInTheDocument();
  });

  it('defaults to first visible tab when URL does not match an artifact tab', async () => {
    renderResult = renderArtifactsAtPath('/administration/unknown_artifact_path');

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-endpointExceptions')).toBeInTheDocument();
    });

    const tabs = renderResult.getByRole('tablist');
    expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent(
      ENDPOINT_EXCEPTIONS_TAB
    );
  });

  it('shows no privileges page when host isolation exceptions URL is visited without access', async () => {
    mockUseHostIsolationExceptionsAccess.mockReturnValue({
      hasAccessToHostIsolationExceptions: false,
      isHostIsolationExceptionsAccessLoading: false,
    });
    renderResult = renderArtifactsAtPath(HOST_ISOLATION_EXCEPTIONS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('noPrivilegesPage')).toBeInTheDocument();
    });
    expect(
      renderResult.queryByTestId('artifacts-stub-hostIsolationExceptions')
    ).not.toBeInTheDocument();
    // The hidden tab can't be selected, so the first visible tab is
    expect(
      within(renderResult.getByRole('tablist')).getByRole('tab', { selected: true })
    ).toHaveTextContent(ENDPOINT_EXCEPTIONS_TAB);
  });

  it('shows a loading indicator while host isolation exceptions access is resolving', async () => {
    mockUseHostIsolationExceptionsAccess.mockReturnValue({
      hasAccessToHostIsolationExceptions: false,
      isHostIsolationExceptionsAccessLoading: true,
    });
    renderResult = renderArtifactsAtPath(HOST_ISOLATION_EXCEPTIONS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifactsPage-hieAccessLoading')).toBeInTheDocument();
    });
    expect(renderResult.queryByTestId('noPrivilegesPage')).not.toBeInTheDocument();
  });

  // Non-obvious edge: the in-content back link was removed, and the header's `back` only
  // appears when this page was opened from a policy's artifact empty-state ("Manage" action) —
  // never when reached from the side nav — so it must be absent by default.
  it('does not show a header back button when opened without a policy-origin route state', async () => {
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-trustedApps')).toBeInTheDocument();
    });
    expect(renderResult.queryByTestId(APP_HEADER_TEST_SUBJECTS.back)).not.toBeInTheDocument();
  });

  it('shows and navigates a header back button to the originating policy when route state carries a policy origin', async () => {
    const user = userEvent.setup();
    const policyBackPath = '/administration/policy/abc123/trusted_apps';
    const policyBackRouteState: ListPageRouteState = {
      onBackButtonNavigateTo: [APP_UI_ID, { path: policyBackPath }],
      backButtonUrl: `/app/security${policyBackPath}`,
      backButtonLabel: 'Test policy policy',
    };

    act(() => {
      history.push(TRUSTED_APPS_PATH, policyBackRouteState);
    });
    renderResult = mockedContext.render(<ArtifactsPage />);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-trustedApps')).toBeInTheDocument();
    });

    const backButton = renderResult.getByTestId(APP_HEADER_TEST_SUBJECTS.back);
    expect(backButton).toHaveAccessibleName(`Back to ${policyBackRouteState.backButtonLabel}`);

    await user.click(backButton);

    await waitFor(() => {
      expect(history.location.pathname).toBe(policyBackPath);
    });
  });

  // Non-obvious edge: each artifact tab links to its own doc page; Custom YARA signatures has
  // no dedicated doc page and intentionally falls back to the general endpoint-artifacts link.
  it('uses a per-tab doc link, falling back to the endpoint artifacts link for custom YARA signatures', async () => {
    renderResult = renderArtifactsAtPath(TRUSTED_APPS_PATH);

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-trustedApps')).toBeInTheDocument();
    });
    await openAppMenuOverflow();
    expect(renderResult.getByTestId(APP_HEADER_TEST_SUBJECTS.menuDocumentation)).toHaveAttribute(
      'href',
      mockedContext.coreStart.docLinks.links.securitySolution.trustedApps
    );

    act(() => {
      history.push(CUSTOM_YARA_SIGNATURES_PATH);
    });

    await waitFor(() => {
      expect(renderResult.getByTestId('artifacts-stub-customYaraSignatures')).toBeInTheDocument();
    });
    await openAppMenuOverflow();
    expect(renderResult.getByTestId(APP_HEADER_TEST_SUBJECTS.menuDocumentation)).toHaveAttribute(
      'href',
      mockedContext.coreStart.docLinks.links.securitySolution.endpointArtifacts
    );
  });
});
