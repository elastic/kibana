/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { AppMenuItemType } from '@kbn/app-menu';
import { SecurityPageName } from '@kbn/deeplinks-security';
import type { MigrationTaskStats } from '../../../../common/siem_migrations/model/common.gen';
import type { MigrationType } from '../../../../common/siem_migrations/types';
import { OnboardingCardId } from '../../../onboarding/constants';
import { useAddIntegrationsMenuItem } from '../../../common/components/app_header/use_add_integrations_menu_item';
import { useKibana, useNavigation } from '../../../common/lib/kibana';
import { useMigrationAppHeaderProps } from './use_migration_app_header_props';

jest.mock('../../../common/lib/kibana');
jest.mock('../../../common/components/app_header/use_add_integrations_menu_item');

const DOC_LINK = 'https://docs.test';
const INTEGRATIONS_HREF = '/app/integrations/browse/security';

const addIntegrationsMenuItem: AppMenuItemType = {
  id: 'addIntegrations',
  label: 'Add integrations',
  iconType: 'tablePlus',
  href: INTEGRATIONS_HREF,
  overflow: true,
  testId: 'securityAppHeaderAddIntegrations',
};

const navigateTo = jest.fn();
const getAppUrl = jest.fn((params: { path?: string }) => `/app/security/manage${params.path}`);

const migrationsStats = [{ id: 'migration-1' }] as MigrationTaskStats[];

const renderHeaderProps = (migrationType?: MigrationType, stats = migrationsStats) =>
  renderHook(() => useMigrationAppHeaderProps({ migrationType, migrationsStats: stats })).result
    .current;

describe('useMigrationAppHeaderProps', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useNavigation as jest.Mock).mockReturnValue({ navigateTo, getAppUrl });
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        docLinks: { links: { securitySolution: { siemMigrations: DOC_LINK } } },
      },
    });
    (useAddIntegrationsMenuItem as jest.Mock).mockReturnValue(undefined);
  });

  it.each([
    ['rule', OnboardingCardId.siemMigrationsRules],
    ['dashboard', OnboardingCardId.siemMigrationsDashboards],
    ['workflow', OnboardingCardId.siemMigrationsWorkflows],
  ] as const)(
    'should send "Add another migration" for %s migrations to the matching onboarding card',
    (migrationType, cardId) => {
      const { menu } = renderHeaderProps(migrationType);

      menu?.primaryActionItem?.run?.({} as never);

      expect(navigateTo).toHaveBeenCalledWith({
        deepLinkId: SecurityPageName.siemMigrationsManage,
        path: `#${cardId}`,
      });
    }
  );

  it('should link "Add another migration" to the workflows onboarding card for workflow migrations', () => {
    const { menu } = renderHeaderProps('workflow');

    expect(menu?.primaryActionItem?.href).toBe(
      `/app/security/manage#${OnboardingCardId.siemMigrationsWorkflows}`
    );
  });

  it('should not offer "Add another migration" when there are no migrations', () => {
    const { menu } = renderHeaderProps('workflow', []);

    expect(menu?.primaryActionItem).toBeUndefined();
  });

  it('includes Add integrations when the user can open Integrations', () => {
    (useAddIntegrationsMenuItem as jest.Mock).mockReturnValue(addIntegrationsMenuItem);

    const { result } = renderHook(() => useMigrationAppHeaderProps());

    expect(result.current.docLink).toBe(DOC_LINK);
    expect(result.current.menu?.primaryActionItem).toBeUndefined();
    expect(result.current.menu?.items).toEqual([
      expect.objectContaining({
        id: 'addIntegrations',
        testId: 'addIntegrationsButton',
        label: 'Add integrations',
        href: INTEGRATIONS_HREF,
        order: 1,
        overflow: true,
      }),
    ]);

    const [item] = result.current.menu?.items ?? [];
    if (item && 'run' in item) {
      item.run?.();
    }
    expect(navigateTo).toHaveBeenCalledWith({ url: INTEGRATIONS_HREF });
  });

  it('omits Add integrations when Integrations is unavailable and still returns the doc link', () => {
    const { result } = renderHook(() => useMigrationAppHeaderProps());

    expect(result.current.docLink).toBe(DOC_LINK);
    expect(result.current.menu?.items).toEqual([]);
  });

  it('keeps Add another migration as the primary action when migrations exist', () => {
    (useAddIntegrationsMenuItem as jest.Mock).mockReturnValue(addIntegrationsMenuItem);

    const { result: withIntegrations } = renderHook(() =>
      useMigrationAppHeaderProps({ migrationType: 'rule', migrationsStats })
    );

    expect(withIntegrations.current.menu?.primaryActionItem).toEqual(
      expect.objectContaining({
        id: 'addAnotherMigration',
        testId: 'addAnotherMigrationButton',
      })
    );
    expect(withIntegrations.current.menu?.items).toEqual([
      expect.objectContaining({ testId: 'addIntegrationsButton' }),
    ]);

    (useAddIntegrationsMenuItem as jest.Mock).mockReturnValue(undefined);

    const { result: withoutIntegrations } = renderHook(() =>
      useMigrationAppHeaderProps({ migrationType: 'rule', migrationsStats })
    );

    expect(withoutIntegrations.current.menu?.primaryActionItem).toEqual(
      expect.objectContaining({
        id: 'addAnotherMigration',
        testId: 'addAnotherMigrationButton',
      })
    );
    expect(withoutIntegrations.current.menu?.items).toEqual([]);
  });
});
