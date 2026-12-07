/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { BehaviorSubject } from 'rxjs';
import { render, screen } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { ViewMode } from '@kbn/presentation-publishing';

import type { DashboardApi, DashboardInternalApi } from '../../../dashboard_api/types';
import { DashboardContext } from '../../../dashboard_api/use_dashboard_api';
import { DashboardInternalContext } from '../../../dashboard_api/use_dashboard_internal_api';
import { screenshotModeService } from '../../../services/kibana_services';
import { AwaitingFiltersScreen } from './awaiting_filters_screen';

const mockApplyUnpublishedChanges = jest.fn();
let mockHasUnpublishedChanges = false;

jest.mock('../../../dashboard_api/use_apply_unpublished_changes', () => ({
  useApplyUnpublishedChanges: () => ({
    hasUnpublishedChanges: mockHasUnpublishedChanges,
    applyUnpublishedChanges: mockApplyUnpublishedChanges,
  }),
}));

jest.mock('@kbn/react-kibana-context-theme', () => ({
  useKibanaIsDarkMode: () => false,
}));

describe('AwaitingFiltersScreen', () => {
  const renderScreen = ({
    viewMode = 'view',
    requiredChildIds = [],
  }: {
    viewMode?: ViewMode;
    requiredChildIds?: string[] | undefined;
  } = {}) => {
    const dashboardApi = {
      viewMode$: new BehaviorSubject<ViewMode>(viewMode),
      children$: new BehaviorSubject({}),
    } as unknown as DashboardApi;
    const dashboardInternalApi = {
      requiredChildIds$: new BehaviorSubject<string[] | undefined>(requiredChildIds),
    } as unknown as DashboardInternalApi;
    return render(
      <I18nProvider>
        <EuiThemeProvider>
          <DashboardContext.Provider value={dashboardApi}>
            <DashboardInternalContext.Provider value={dashboardInternalApi}>
              <AwaitingFiltersScreen />
            </DashboardInternalContext.Provider>
          </DashboardContext.Provider>
        </EuiThemeProvider>
      </I18nProvider>
    );
  };

  beforeEach(() => {
    mockHasUnpublishedChanges = false;
    mockApplyUnpublishedChanges.mockClear();
    jest.spyOn(screenshotModeService, 'isScreenshotMode').mockReturnValue(false);
  });

  describe('in screenshot mode', () => {
    beforeEach(() => {
      jest.spyOn(screenshotModeService, 'isScreenshotMode').mockReturnValue(true);
    });

    test('shows a static message', () => {
      renderScreen();

      expect(screen.getByText('Waiting for required controls')).toBeInTheDocument();
      expect(screen.getByTestId('dashboardAwaitingRequiredFiltersScreenshot')).toBeInTheDocument();
    });

    test('does not show a skeleton while the required controls are still unknown', () => {
      renderScreen({ requiredChildIds: undefined });

      expect(screen.queryByTestId('dashboardAwaitingRequiredFiltersSkeleton')).toBeNull();
      expect(screen.getByTestId('dashboardAwaitingRequiredFiltersScreenshot')).toBeInTheDocument();
    });

    test('does not prompt for a selection or offer Apply, even with unapplied changes', () => {
      mockHasUnpublishedChanges = true;
      renderScreen();

      expect(screen.queryByTestId('dashboardAwaitingRequiredFiltersSubtitle')).toBeNull();
      expect(screen.queryByTestId('dashboardAwaitingPublishSubtitle')).toBeNull();
      expect(screen.queryByTestId('dashboardAwaitingRequiredFiltersApply')).toBeNull();
    });

    test('keeps the "Waiting" title in read-only previews', () => {
      renderScreen({ viewMode: 'non-interactive' });

      expect(screen.getByText('Waiting for required controls')).toBeInTheDocument();
      expect(screen.queryByText('Required controls are empty')).toBeNull();
    });
  });

  describe('outside screenshot mode', () => {
    test('prompts for a selection', () => {
      renderScreen();

      expect(screen.getByTestId('dashboardAwaitingRequiredFiltersSubtitle')).toBeInTheDocument();
      expect(screen.queryByTestId('dashboardAwaitingRequiredFiltersScreenshot')).toBeNull();
    });

    test('offers Apply once all required controls have values but changes are unapplied', () => {
      mockHasUnpublishedChanges = true;
      renderScreen();

      expect(screen.getByTestId('dashboardAwaitingPublishSubtitle')).toBeInTheDocument();
      expect(screen.getByTestId('dashboardAwaitingRequiredFiltersApply')).toBeInTheDocument();
    });

    test('shows a read-only message without actions in read-only previews', () => {
      mockHasUnpublishedChanges = true;
      renderScreen({ viewMode: 'non-interactive' });

      expect(screen.getByText('Required controls are empty')).toBeInTheDocument();
      expect(screen.getByTestId('dashboardAwaitingRequiredFiltersReadOnly')).toBeInTheDocument();
      expect(screen.queryByTestId('dashboardAwaitingRequiredFiltersApply')).toBeNull();
    });
  });
});
