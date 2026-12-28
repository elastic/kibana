/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { ApmMainTemplate } from '.';

const mockUseApmAppMenuConfig = jest.fn((): AppMenuConfig | undefined => undefined);
const mockUseHasApmData = jest.fn();

jest.mock('../../app_root/apm_app_menu/apm_app_menu_context', () => ({
  useApmAppMenuConfig: () => mockUseApmAppMenuConfig(),
}));

const mockPageTemplate = jest.fn(
  // Like the real template, `noDataConfig` replaces the children
  ({ children, noDataConfig }: { children: React.ReactNode; noDataConfig?: unknown }) => (
    <div data-test-subj="mockObservabilityPageTemplate">{noDataConfig ? null : children}</div>
  )
);

jest.mock('@kbn/shared-ux-page-no-data', () => ({
  NoDataPage: () => <div data-test-subj="kbnNoDataPage" />,
}));

jest.mock('./use_has_apm_data', () => ({
  useHasApmData: () => mockUseHasApmData(),
}));

jest.mock('../../../../hooks/use_fetcher', () => ({
  useFetcher: () => ({ data: undefined, status: 'success' }),
}));

jest.mock('../../../../hooks/use_default_ai_assistant_starter_prompts_for_apm', () => ({
  useDefaultAiAssistantStarterPromptsForAPM: () => {},
}));

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      docLinks: { links: { observability: { guide: 'https://example.com' } } },
      observabilityShared: {
        navigation: { PageTemplate: mockPageTemplate },
      },
      application: { capabilities: { savedObjectsManagement: { edit: false } } },
      share: { url: { locators: { get: () => undefined } } },
    },
  }),
}));

const registeredMenu: AppMenuConfig = {
  items: [
    {
      id: 'alerts',
      label: 'Alerts',
      href: '/alerts',
      iconType: 'bell',
      testId: 'apmAlertAndRulesHeaderLink',
    },
    {
      id: 'settings',
      label: 'Settings',
      href: '/app/apm/settings',
      iconType: 'gear',
      testId: 'apmSettingsHeaderLink',
      overflow: true,
    },
  ],
  primaryActionItem: {
    id: 'addData',
    label: 'Add data',
    href: '/add-data',
    iconType: 'plusCircle',
    testId: 'apmAddDataHeaderLink',
  },
};

function renderTemplate(ui: React.ReactElement, path = '/services') {
  const history = createMemoryHistory({ initialEntries: [path] });
  return render(
    <MockAppHeaderProvider>
      <Router history={history}>{ui}</Router>
    </MockAppHeaderProvider>
  );
}

describe('ApmMainTemplate', () => {
  beforeEach(() => {
    mockPageTemplate.mockClear();
    mockUseHasApmData.mockReturnValue({ hasApmData: true, isCheckingApmData: false });
    mockUseApmAppMenuConfig.mockReturnValue(undefined);
  });

  it('renders AppHeader, the search bar and the children', () => {
    renderTemplate(
      <ApmMainTemplate header={{ title: 'Service inventory' }} searchBar={<div>search</div>}>
        <div>body</div>
      </ApmMainTemplate>
    );

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(
      'Service inventory'
    );
    expect(screen.getByText('search')).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
    expect(screen.queryByTestId('kbnNoDataPage')).not.toBeInTheDocument();

    expect(mockPageTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        pageSectionProps: expect.objectContaining({ paddingSize: 'none' }),
      }),
      expect.anything()
    );
  });

  it('merges the registered app menu into AppHeader', async () => {
    mockUseApmAppMenuConfig.mockReturnValue(registeredMenu);

    renderTemplate(
      <ApmMainTemplate header={{ title: 'Dependencies' }}>
        <div>body</div>
      </ApmMainTemplate>
    );

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Dependencies');
    // primaryActionItem stays outside the overflow limit and is always visible on the title row
    expect(await screen.findByTestId('apmAddDataHeaderLink')).toBeInTheDocument();
  });

  it('composes page-local menu items with the registered app menu', async () => {
    mockUseApmAppMenuConfig.mockReturnValue(registeredMenu);

    renderTemplate(
      <ApmMainTemplate
        header={{
          title: 'opbeans-java',
          menu: {
            items: [
              {
                id: 'exploreData',
                label: 'Explore data',
                href: '/explore',
                iconType: 'chartBarVerticalStack',
                testId: 'apmAnalyzeDataButtonExploreDataButton',
              },
            ],
          },
        }}
      >
        <div>body</div>
      </ApmMainTemplate>
    );

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('opbeans-java');
    // Global primary is preserved when the page only adds items
    expect(await screen.findByTestId('apmAddDataHeaderLink')).toBeInTheDocument();
  });

  it('lets Explore data as primaryActionItem replace Add data on the title row', async () => {
    mockUseApmAppMenuConfig.mockReturnValue(registeredMenu);

    renderTemplate(
      <ApmMainTemplate
        header={{
          title: 'elastic-co-frontend',
          menu: {
            primaryActionItem: {
              id: 'exploreData',
              label: 'Explore data',
              href: '/explore',
              iconType: 'chartBarVerticalStack',
              testId: 'apmAnalyzeDataButtonExploreDataButton',
            },
          },
        }}
      >
        <div>body</div>
      </ApmMainTemplate>
    );

    expect(await screen.findByTestId('apmAnalyzeDataButtonExploreDataButton')).toBeInTheDocument();
    expect(screen.queryByTestId('apmAddDataHeaderLink')).not.toBeInTheDocument();
  });

  it('lets page-local primaryActionItem replace Add data on the title row', async () => {
    mockUseApmAppMenuConfig.mockReturnValue(registeredMenu);

    renderTemplate(
      <ApmMainTemplate
        header={{
          title: 'My group',
          menu: {
            primaryActionItem: {
              id: 'editServiceGroup',
              label: 'Edit group',
              iconType: 'pencil',
              testId: 'apmEditButtonEditGroupButton',
              run: () => {},
            },
          },
        }}
      >
        <div>body</div>
      </ApmMainTemplate>
    );

    expect(await screen.findByTestId('apmEditButtonEditGroupButton')).toBeInTheDocument();
    expect(screen.queryByTestId('apmAddDataHeaderLink')).not.toBeInTheDocument();
  });

  describe('when there is no APM data', () => {
    const header = {
      title: 'Traces',
      tabs: [{ id: 'inventory', label: 'Inventory', href: '/inventory' }],
      menu: {
        primaryActionItem: {
          id: 'exploreTraces',
          label: 'Explore traces',
          href: '/explore',
          iconType: 'productDiscover',
          testId: 'apmTracesExploreInDiscoverButton',
        },
      },
    };
    const template = (
      <ApmMainTemplate header={header} searchBar={<div>search</div>}>
        <div>body</div>
      </ApmMainTemplate>
    );

    beforeEach(() => {
      mockUseApmAppMenuConfig.mockReturnValue(registeredMenu);
      mockUseHasApmData.mockReturnValue({ hasApmData: false, isCheckingApmData: false });
    });

    it('keeps the header title above the no data card and hides the page content', () => {
      renderTemplate(template);

      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Traces');
      expect(screen.getByTestId('kbnNoDataPage')).toBeInTheDocument();
      expect(screen.queryByText('Inventory')).not.toBeInTheDocument();
      expect(screen.queryByText('search')).not.toBeInTheDocument();
      expect(screen.queryByText('body')).not.toBeInTheDocument();
    });

    it('only shows the Settings and Add data actions', async () => {
      renderTemplate(template);

      expect(await screen.findByTestId('apmAddDataHeaderLink')).toBeInTheDocument();
      // The jsdom container is narrow, so the menu collapses every other item into "More"
      await userEvent.click(screen.getByTestId('app-menu-overflow-button'));

      expect(await screen.findByTestId('apmSettingsHeaderLink')).toBeInTheDocument();
      expect(screen.queryByTestId('apmAlertAndRulesHeaderLink')).not.toBeInTheDocument();
      expect(screen.queryByTestId('apmTracesExploreInDiscoverButton')).not.toBeInTheDocument();
    });

    it('only shows the header title while checking, with the page content mounted but hidden', () => {
      mockUseHasApmData.mockReturnValue({ hasApmData: false, isCheckingApmData: true });

      renderTemplate(template);

      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Traces');
      expect(screen.queryByTestId('kbnNoDataPage')).not.toBeInTheDocument();
      expect(screen.queryByText('Inventory')).not.toBeInTheDocument();
      expect(screen.getByText('search')).not.toBeVisible();
      expect(screen.getByText('body')).not.toBeVisible();
    });

    describe.each(['/settings/general-settings', '/diagnostics'])('on %s', (path) => {
      it.each([true, false])(
        'renders the page tabs and content when isCheckingApmData is %s',
        (isCheckingApmData) => {
          mockUseHasApmData.mockReturnValue({ hasApmData: false, isCheckingApmData });

          renderTemplate(template, path);

          expect(screen.queryByTestId('kbnNoDataPage')).not.toBeInTheDocument();
          expect(screen.getByText('Inventory')).toBeInTheDocument();
          expect(screen.getByText('body')).toBeVisible();
        }
      );

      it('keeps the page action and only the Settings and Add data global actions', async () => {
        renderTemplate(template, path);

        expect(await screen.findByTestId('apmTracesExploreInDiscoverButton')).toBeInTheDocument();
        await userEvent.click(screen.getByTestId('app-menu-overflow-button'));

        expect(await screen.findByTestId('apmSettingsHeaderLink')).toBeInTheDocument();
        expect(screen.getByTestId('apmAddDataHeaderLink')).toBeInTheDocument();
        expect(screen.queryByTestId('apmAlertAndRulesHeaderLink')).not.toBeInTheDocument();
      });
    });
  });
});
