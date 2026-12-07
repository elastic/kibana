/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo } from 'react';

import { EuiSkeletonLoading, EuiSkeletonText, EuiSkeletonTitle, EuiSpacer } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { RouteComponentProps } from 'react-router-dom';

import type { RelatedIntegration } from '@kbn/security-solution-detection-common';
import { SiemMigrationTaskStatus } from '../../../../common/siem_migrations/constants';
import { useNavigation } from '../../../common/lib/kibana';
import { SecuritySolutionPageWrapper } from '../../../common/components/page_wrapper';
import { SecurityPageName } from '../../../app/types';

import { MigrationRulesTable } from '../components/rules_table';
import { NeedAdminForUpdateRulesCallOut } from '../../../detection_engine/rule_management/components/callouts/need_admin_for_update_rules_callout';
import { MissingPrivilegesCallOut } from './missing_privileges_callout';
import { UnknownMigration } from '../../common/components';
import { useLatestStats } from '../service/hooks/use_latest_stats';
import { RuleMigrationDataInputWrapper } from '../components/data_input_flyout/data_input_wrapper';
import { MigrationReadyPanel } from '../components/migration_status_panels/migration_ready_panel';
import { MigrationProgressPanel } from '../../common/components/migration_panels/migration_progress_panel';
import { useInvalidateGetMigrationRules } from '../logic/use_get_migration_rules';
import { useInvalidateGetMigrationPrebuiltRules } from '../logic/use_get_migration_prebuilt_rules';
import { useInvalidateGetMigrationTranslationStats } from '../logic/use_get_migration_translation_stats';
import { useGetIntegrations } from '../service/hooks/use_get_integrations';
import { RuleMigrationsUploadMissingPanel } from '../components/migration_status_panels/upload_missing_panel';
import { useMigrationAppHeaderProps } from '../../common/hooks/use_migration_app_header_props';
import { MigrationSelectorRow } from '../../common/components/migration_selector';
import { EmptyMigrationRulesPage } from './empty';
import * as i18n from './translations';

export type MigrationRulesPageProps = RouteComponentProps<{ migrationId?: string }>;

export const MigrationRulesPage: React.FC<MigrationRulesPageProps> = React.memo(
  ({
    match: {
      params: { migrationId },
    },
  }) => {
    const { navigateTo } = useNavigation();
    const { data, isLoading, refreshStats } = useLatestStats();
    const ruleMigrationsStats = useMemo(() => data.slice().reverse(), [data]); // Show the most recent migration first

    const [integrations, setIntegrations] = React.useState<
      Record<string, RelatedIntegration> | undefined
    >();
    const { getIntegrations, isLoading: isIntegrationsLoading } =
      useGetIntegrations(setIntegrations);

    useEffect(() => {
      getIntegrations();
    }, [getIntegrations]);

    useEffect(() => {
      if (isLoading || ruleMigrationsStats.length === 0) {
        return;
      }

      // Navigate to the most recent migration if none is selected
      if (!migrationId) {
        navigateTo({
          deepLinkId: SecurityPageName.siemMigrationsRules,
          path: ruleMigrationsStats[0].id,
        });
      }
    }, [isLoading, migrationId, navigateTo, ruleMigrationsStats]);

    const onMigrationIdChange = useCallback(
      (selectedId?: string) => {
        navigateTo({ deepLinkId: SecurityPageName.siemMigrationsRules, path: selectedId });
      },
      [navigateTo]
    );

    const { menu, docLink } = useMigrationAppHeaderProps({
      migrationType: 'rule',
      migrationsStats: ruleMigrationsStats,
    });

    const invalidateGetRuleMigrations = useInvalidateGetMigrationRules();
    const invalidateGetMigrationPrebuiltRules = useInvalidateGetMigrationPrebuiltRules();
    const invalidateGetMigrationTranslationStats = useInvalidateGetMigrationTranslationStats();
    const refetchData = useCallback(() => {
      if (!migrationId) {
        return;
      }
      refreshStats();
      invalidateGetRuleMigrations(migrationId);
      invalidateGetMigrationPrebuiltRules(migrationId);
      invalidateGetMigrationTranslationStats(migrationId);
    }, [
      invalidateGetMigrationPrebuiltRules,
      invalidateGetMigrationTranslationStats,
      invalidateGetRuleMigrations,
      migrationId,
      refreshStats,
    ]);

    const selectedMigrationStats = useMemo(
      () => ruleMigrationsStats.find((stats) => stats.id === migrationId),
      [ruleMigrationsStats, migrationId]
    );

    const content = useMemo(() => {
      if (ruleMigrationsStats.length === 0 && !migrationId) {
        return <EmptyMigrationRulesPage />;
      }
      const migrationStats = selectedMigrationStats;
      if (!migrationId || !migrationStats) {
        return <UnknownMigration />;
      }
      return (
        <RuleMigrationDataInputWrapper onFlyoutClosed={refetchData}>
          <>
            {migrationStats.status === SiemMigrationTaskStatus.FINISHED && (
              <>
                <RuleMigrationsUploadMissingPanel
                  migrationStats={migrationStats}
                  topSpacerSize="s"
                />
                <EuiSpacer size="m" />
                <MigrationRulesTable
                  refetchData={refetchData}
                  integrations={integrations}
                  isIntegrationsLoading={isIntegrationsLoading}
                  migrationStats={migrationStats}
                />
              </>
            )}
            {[
              SiemMigrationTaskStatus.READY,
              SiemMigrationTaskStatus.INTERRUPTED,
              SiemMigrationTaskStatus.STOPPED,
            ].includes(migrationStats.status) && (
              <>
                <EuiSpacer size="m" />
                <MigrationReadyPanel migrationStats={migrationStats} />
              </>
            )}
            {migrationStats.status === SiemMigrationTaskStatus.RUNNING && (
              <>
                <EuiSpacer size="m" />
                <MigrationProgressPanel migrationStats={migrationStats} migrationType="rule" />
              </>
            )}
          </>
        </RuleMigrationDataInputWrapper>
      );
    }, [
      migrationId,
      refetchData,
      ruleMigrationsStats,
      selectedMigrationStats,
      integrations,
      isIntegrationsLoading,
    ]);

    return (
      <SecuritySolutionPageWrapper>
        <AppHeader title={i18n.PAGE_TITLE} menu={menu} docLink={docLink} spacing="bleed" />
        <MigrationSelectorRow
          migrationsStats={ruleMigrationsStats}
          selectedMigrationId={migrationId}
          onMigrationIdChange={onMigrationIdChange}
        />
        <NeedAdminForUpdateRulesCallOut />
        <MissingPrivilegesCallOut />
        <EuiSkeletonLoading
          key={migrationId}
          data-test-subj="migrationRulesPageLoading"
          isLoading={isLoading}
          loadingContent={
            <>
              <EuiSkeletonTitle />
              <EuiSkeletonText />
            </>
          }
          loadedContent={content}
        />
      </SecuritySolutionPageWrapper>
    );
  }
);
MigrationRulesPage.displayName = 'MigrationRulesPage';
