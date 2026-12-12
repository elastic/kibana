/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MockInstance } from 'vitest';
import React from 'react';
import { screen } from '@testing-library/react';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';

import { buildCasesPermissions, renderWithTestingProviders } from '../../../common/mock';
import { KibanaServices } from '../../../common/lib/kibana';
import * as casesAppHeaderModule from '../../app/cases_app_header';
import { CasesListAppHeader } from './cases_list_app_header';
import { getListMenu } from './header_menu';
import { allCasesPermissions } from '../../../common/mock/permissions';
import * as listI18n from '../translations';

vi.mock('../../../common/navigation/hooks');

describe('CasesListAppHeader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the app header with the Cases title', () => {
    renderWithTestingProviders(<CasesListAppHeader />);

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.root)).toBeInTheDocument();
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Cases');
  });

  it('passes docLink to CasesAppHeader', () => {
    const spy = vi.spyOn(casesAppHeaderModule, 'CasesAppHeader');

    renderWithTestingProviders(<CasesListAppHeader />);

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        docLink: expect.stringMatching(/explore-analyze\/cases$/),
      }),
      expect.anything()
    );

    spy.mockRestore();
  });

  it('displays the create new case action when the user has create privileges', () => {
    renderWithTestingProviders(<CasesListAppHeader />, {
      wrapperProps: { permissions: buildCasesPermissions({ create: true }) },
    });

    expect(screen.getByTestId('createNewCaseBtn')).toBeInTheDocument();
  });

  it('does not display the create new case action when the user does not have create privileges', () => {
    renderWithTestingProviders(<CasesListAppHeader />, {
      wrapperProps: { permissions: buildCasesPermissions({ create: false }) },
    });

    expect(screen.queryByTestId('createNewCaseBtn')).not.toBeInTheDocument();
  });

  it('displays the configure button when the user has settings privileges', async () => {
    renderWithTestingProviders(<CasesListAppHeader />, {
      wrapperProps: { permissions: buildCasesPermissions({ settings: true }) },
    });

    await openAppMenuOverflow();

    expect(await screen.findByTestId('configure-case-button')).toBeInTheDocument();
  });

  it('does not display the configure button when the user does not have settings privileges', async () => {
    renderWithTestingProviders(<CasesListAppHeader />, {
      wrapperProps: { permissions: buildCasesPermissions({ settings: false }) },
    });

    await openAppMenuOverflow();

    expect(screen.queryByTestId('configure-case-button')).not.toBeInTheDocument();
  });

  it('displays both the create action and configure button with create and settings privileges', async () => {
    renderWithTestingProviders(<CasesListAppHeader />, {
      wrapperProps: { permissions: buildCasesPermissions({ create: true, settings: true }) },
    });

    expect(screen.getByTestId('createNewCaseBtn')).toBeInTheDocument();

    await openAppMenuOverflow();

    expect(await screen.findByTestId('configure-case-button')).toBeInTheDocument();
  });

  it('does not display any case-specific menu items when the user has no create or settings privileges', async () => {
    renderWithTestingProviders(<CasesListAppHeader />, {
      wrapperProps: { permissions: buildCasesPermissions({ create: false, settings: false }) },
    });

    expect(screen.queryByTestId('createNewCaseBtn')).not.toBeInTheDocument();

    await openAppMenuOverflow();

    expect(screen.queryByTestId('configure-case-button')).not.toBeInTheDocument();
  });

  describe('templates button', () => {
    let getConfigSpy: MockInstance;

    afterEach(() => {
      getConfigSpy?.mockRestore();
    });

    it('does not display the templates button when the templates feature flag is disabled', async () => {
      renderWithTestingProviders(<CasesListAppHeader />, {
        wrapperProps: {
          permissions: buildCasesPermissions({ manageTemplates: true, settings: false }),
        },
      });

      await openAppMenuOverflow();

      expect(screen.queryByTestId('cases-templates-button')).not.toBeInTheDocument();
    });

    it('displays the templates button when the feature flag is enabled and the user has manageTemplates permission', async () => {
      getConfigSpy = vi
        .spyOn(KibanaServices, 'getConfig')
        .mockReturnValue({ templates: { enabled: true } } as ReturnType<
          typeof KibanaServices.getConfig
        >);

      renderWithTestingProviders(<CasesListAppHeader />, {
        wrapperProps: { permissions: buildCasesPermissions({ manageTemplates: true }) },
      });

      await openAppMenuOverflow();

      expect(await screen.findByTestId('cases-templates-button')).toBeInTheDocument();
    });

    it('does not display the templates button when the user lacks manageTemplates permission', () => {
      getConfigSpy = vi
        .spyOn(KibanaServices, 'getConfig')
        .mockReturnValue({ templates: { enabled: true } } as ReturnType<
          typeof KibanaServices.getConfig
        >);

      renderWithTestingProviders(<CasesListAppHeader />, {
        wrapperProps: { permissions: buildCasesPermissions({ manageTemplates: false }) },
      });

      expect(screen.queryByTestId('cases-templates-button')).not.toBeInTheDocument();
    });

    it('displays the templates button even when the user lacks settings permission', async () => {
      getConfigSpy = vi
        .spyOn(KibanaServices, 'getConfig')
        .mockReturnValue({ templates: { enabled: true } } as ReturnType<
          typeof KibanaServices.getConfig
        >);

      renderWithTestingProviders(<CasesListAppHeader />, {
        wrapperProps: {
          permissions: buildCasesPermissions({ settings: false, manageTemplates: true }),
        },
      });

      await openAppMenuOverflow();

      expect(await screen.findByTestId('cases-templates-button')).toBeInTheDocument();
      expect(screen.queryByTestId('configure-case-button')).not.toBeInTheDocument();
    });
  });

  describe('action license tooltip (getListMenu)', () => {
    const baseArgs = {
      permissions: allCasesPermissions(),
      isTemplatesEnabled: false,
      navigateToCreateCase: vi.fn(),
      navigateToConfigureCases: vi.fn(),
      navigateToCasesTemplates: vi.fn(),
      getCasesTemplatesUrl: vi.fn().mockReturnValue('/templates'),
    };

    it('does not set tooltipContent when action license is fully enabled', () => {
      const menu = getListMenu({
        ...baseArgs,
        actionLicense: {
          id: '.jira',
          name: 'Jira',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
        },
      });

      const configureItem = menu.items?.find((item) => item.id === 'configureCases');
      expect(configureItem).toBeDefined();
      expect(configureItem?.tooltipContent).toBeUndefined();
    });

    it('sets license tooltip when enabledInLicense is false', () => {
      const menu = getListMenu({
        ...baseArgs,
        actionLicense: {
          id: '.jira',
          name: 'Jira',
          enabled: false,
          enabledInConfig: true,
          enabledInLicense: false,
        },
      });

      const configureItem = menu.items?.find((item) => item.id === 'configureCases');
      expect(configureItem).toBeDefined();
      expect(configureItem?.tooltipContent).toBe(listI18n.ACTION_LICENSE_REQUIRED);
    });

    it('sets config tooltip when enabledInConfig is false', () => {
      const menu = getListMenu({
        ...baseArgs,
        actionLicense: {
          id: '.jira',
          name: 'Jira',
          enabled: false,
          enabledInConfig: false,
          enabledInLicense: true,
        },
      });

      const configureItem = menu.items?.find((item) => item.id === 'configureCases');
      expect(configureItem).toBeDefined();
      expect(configureItem?.tooltipContent).toBe(listI18n.ACTION_LICENSE_DISABLED_BY_CONFIG);
    });

    it('does not set tooltipContent when actionLicense is null', () => {
      const menu = getListMenu({ ...baseArgs, actionLicense: null });

      const configureItem = menu.items?.find((item) => item.id === 'configureCases');
      expect(configureItem).toBeDefined();
      expect(configureItem?.tooltipContent).toBeUndefined();
    });
  });
});
