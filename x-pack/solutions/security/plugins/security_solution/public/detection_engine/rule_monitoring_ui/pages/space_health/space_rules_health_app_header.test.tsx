/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { DE_SPACE_RULES_HEALTH_PATH } from '../../../../../common/constants';
import { useMlJobSettingsMenuItem } from '../../../../common/components/app_header/use_ml_job_settings_menu_item';
import { useAddIntegrationsMenuItem } from '../../../../common/components/app_header/use_add_integrations_menu_item';
import { TestProviders } from '../../../../common/mock';
import { SpaceRulesHealthAppHeader } from './space_rules_health_app_header';

jest.mock('../../../../common/lib/kibana');
jest.mock('../../../../common/components/app_header/use_ml_job_settings_menu_item', () => ({
  useMlJobSettingsMenuItem: jest.fn(() => ({ item: undefined, flyout: null })),
}));
jest.mock('../../../../common/components/app_header/use_add_integrations_menu_item', () => ({
  useAddIntegrationsMenuItem: jest.fn(() => undefined),
}));

const mockMenuItems = () => {
  (useMlJobSettingsMenuItem as jest.Mock).mockReturnValue({
    item: {
      id: 'mlJobSettings',
      label: 'ML job settings',
      overflow: true,
      run: jest.fn(),
      testId: 'mlJobSettingsItem',
    },
    flyout: null,
  });
  (useAddIntegrationsMenuItem as jest.Mock).mockReturnValue({
    id: 'addIntegrations',
    label: 'Add integrations',
    href: '/app/integrations/browse',
    overflow: true,
    testId: 'addIntegrationsItem',
  });
};

const renderHeader = (pathname = '/') =>
  render(
    <TestProviders>
      <MemoryRouter initialEntries={[pathname]}>
        <MockAppHeaderProvider>
          <SpaceRulesHealthAppHeader />
        </MockAppHeaderProvider>
      </MemoryRouter>
    </TestProviders>
  );

describe('SpaceRulesHealthAppHeader', () => {
  it('renders the title and Technical Preview badge without a back link', () => {
    renderHeader();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(
      'Detection Engine Space Rules Health'
    );
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.badge)).toHaveTextContent(
      'Technical Preview'
    );
    expect(screen.queryByTestId(APP_HEADER_TEST_SUBJECTS.back)).not.toBeInTheDocument();
  });

  it('shows ML job settings and Add integrations in the menu at the page route', async () => {
    mockMenuItems();

    renderHeader(DE_SPACE_RULES_HEALTH_PATH);
    await openAppMenuOverflow();

    expect(screen.getByTestId('mlJobSettingsItem')).toBeInTheDocument();
    expect(screen.getByTestId('addIntegrationsItem')).toBeInTheDocument();
  });
});
