/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useCallback, useState } from 'react';
import {
  SiemMigrationRetryFilter,
  SiemMigrationTaskStatus,
} from '../../../../../common/siem_migrations/constants';
import { useStartRulesMigrationModal } from '../../hooks/use_start_rules_migration_modal';
import type { RuleMigrationSettings, RuleMigrationStats } from '../../types';
import { useStartMigration } from '../../logic/use_start_migration';
import { useMigrationSourceStep } from '../migration_source_step/use_migration_source_step';
import { useMissingResources } from '../../../common/hooks/use_missing_resources';
import type { HandleMissingResourcesIndexed } from '../../../common/types';
import { MigrationSource, SplunkDataInputStep } from '../../../common/types';
import { QradarDataInputStep, SentinelDataInputStep } from './types';
import type { RuleMigrationDataInputBodyProps } from './data_input_body';

export interface UseRuleMigrationDataInputParams {
  /** Stats of an existing migration to resume; omit to create a new one. */
  initialMigrationStats?: RuleMigrationStats;
  /** Called with the new migration's stats right after the rules step creates it. */
  onMigrationCreated?: (migrationStats: RuleMigrationStats) => void;
  /**
   * Called when the start request completes without throwing, whether or not the run started
   * (`useStartMigration` semantics). Hosts that must only react to a real start gate Translate on
   * `getMissingCapabilities('all')`, the only reachable not-started path once the modal supplied a
   * connector.
   */
  onStartCompleted: () => void;
}

export interface UseRuleMigrationDataInputResult {
  bodyProps: RuleMigrationDataInputBodyProps;
  migrationStats?: RuleMigrationStats;
  isRetry: boolean;
  isStartLoading: boolean;
  /** Opens the start-migration modal; no-op until a migration exists. */
  onTranslateButtonClick: () => void;
  /** Must be rendered by the host (flyout or canvas). */
  startMigrationModal: React.ReactNode;
}

/**
 * State and actions of the rule migration data input wizard, shared by the Manage Automatic
 * Migrations flyout and the Agent Builder create-migration canvas. The host renders
 * `RuleMigrationDataInputBody` with `bodyProps` and places the Translate action and the modal
 * in its own chrome.
 */
export const useRuleMigrationDataInput = ({
  initialMigrationStats,
  onMigrationCreated: onMigrationCreatedCallback,
  onStartCompleted,
}: UseRuleMigrationDataInputParams): UseRuleMigrationDataInputResult => {
  const {
    migrationSource,
    setMigrationSource,
    migrationSourceDisabled,
    setMigrationSourceDisabled,
    migrationSourceOptions,
  } = useMigrationSourceStep(initialMigrationStats?.vendor ?? MigrationSource.SPLUNK);

  const [migrationStats, setMigrationStats] = useState<RuleMigrationStats | undefined>(
    initialMigrationStats
  );

  const isRetry = migrationStats?.status === SiemMigrationTaskStatus.FINISHED;

  const [dataInputStep, setDataInputStep] = useState<number>(SplunkDataInputStep.Upload);

  const setMissingResourcesStep: HandleMissingResourcesIndexed = useCallback(
    ({ migrationSource: vendor, newMissingResourcesIndexed }) => {
      if (vendor === MigrationSource.QRADAR) {
        if (newMissingResourcesIndexed?.lookups.length) {
          setDataInputStep(QradarDataInputStep.ReferenceSet);
          return;
        }

        // when all reference sets are created, move to the next step
        setDataInputStep((currentStep) => {
          if (!migrationStats?.id) {
            return QradarDataInputStep.Rules;
          }
          // If we are not on the Reference Set step, move to the End step
          if (currentStep !== QradarDataInputStep.ReferenceSet) {
            return QradarDataInputStep.End;
          }
          return QradarDataInputStep.Enhancements;
        });
        return;
      }

      if (vendor === MigrationSource.SENTINEL) {
        if (newMissingResourcesIndexed?.lookups.length) {
          setDataInputStep(SentinelDataInputStep.Watchlists);
          return;
        }
        if (migrationStats?.id) {
          setDataInputStep(SentinelDataInputStep.End);
        }
        return;
      }

      if (newMissingResourcesIndexed?.macros.length) {
        setDataInputStep(SplunkDataInputStep.Macros);
        return;
      }

      if (newMissingResourcesIndexed?.lookups.length) {
        setDataInputStep(SplunkDataInputStep.Lookups);
        return;
      }

      if (migrationStats?.id) {
        setDataInputStep(SplunkDataInputStep.End);
      }
    },
    [migrationStats?.id]
  );

  const { missingResourcesIndexed, onMissingResourcesFetched } = useMissingResources({
    handleMissingResourcesIndexed: setMissingResourcesStep,
    migrationSource,
  });

  const onMigrationCreated = useCallback(
    (createdMigrationStats: RuleMigrationStats) => {
      setMigrationStats(createdMigrationStats);
      setMigrationSourceDisabled(true);
      onMigrationCreatedCallback?.(createdMigrationStats);
    },
    [setMigrationStats, setMigrationSourceDisabled, onMigrationCreatedCallback]
  );

  const { startMigration, isLoading: isStartLoading } = useStartMigration(onStartCompleted);
  const onStartMigrationWithSettings = useCallback(
    (settings: RuleMigrationSettings) => {
      if (!migrationStats?.id) {
        return;
      }

      startMigration(
        migrationStats,
        isRetry ? SiemMigrationRetryFilter.NOT_FULLY_TRANSLATED : undefined,
        settings
      );
    },
    [isRetry, migrationStats, startMigration]
  );
  const { modal: startMigrationModal, showModal: showStartMigrationModal } =
    useStartRulesMigrationModal({
      type: isRetry ? 'retry' : 'start',
      migrationStats,
      onStartMigrationWithSettings,
    });
  const onTranslateButtonClick = useCallback(() => {
    if (migrationStats?.id) {
      showStartMigrationModal();
    }
  }, [migrationStats, showStartMigrationModal]);

  return {
    bodyProps: {
      migrationSource,
      setMigrationSource,
      migrationSourceDisabled: !!migrationStats?.id || migrationSourceDisabled,
      migrationSourceOptions,
      dataInputStep,
      setDataInputStep,
      migrationStats,
      missingResourcesIndexed,
      onMigrationCreated,
      onMissingResourcesFetched,
    },
    migrationStats,
    isRetry,
    isStartLoading,
    onTranslateButtonClick,
    startMigrationModal,
  };
};
