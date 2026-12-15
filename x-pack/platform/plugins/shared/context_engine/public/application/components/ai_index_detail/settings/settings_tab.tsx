/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, EuiSkeletonText, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React from 'react';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import { useAiIndexDreaming } from '../../../hooks/use_ai_index_dreaming';
import { useMemoryEnabled } from '../../../hooks/use_memory_enabled';
import { useRunSettings } from '../../../hooks/use_run_settings';
import { AutomationsSection } from '../automations_section';
import { SpendPanel } from '../spend_panel';
import { AdvancedSection } from './advanced_section';
import { DreamingPanel } from './dreaming_panel';
import { EffortAndCostPanel } from './effort_and_cost_panel';
import { GeneralSection } from './general_section';
import { SettingsSaveBarProvider } from './settings_save_bar';

interface SettingsTabProps {
  isLoading: boolean;
  aiIndex: GetAiIndexResponse | undefined;
  aiIndexId: string;
  onSaved: () => Promise<unknown>;
  isAutomationsUnlocked: boolean;
  showSpendPanel: boolean;
  indexManagementHref: string | undefined;
}

export const SettingsTab = ({
  isLoading,
  aiIndex,
  aiIndexId,
  onSaved,
  isAutomationsUnlocked,
  showSpendPanel,
  indexManagementHref,
}: SettingsTabProps) => {
  const isMemoryEnabled = useMemoryEnabled();
  const { isLoading: isDreamingLoading } = useAiIndexDreaming(aiIndex?.id ?? aiIndexId, {
    enabled: isMemoryEnabled && aiIndex !== undefined,
  });

  const {
    runSettings,
    isLoading: isRunSettingsLoading,
    isError: isRunSettingsError,
  } = useRunSettings(
    aiIndex?.id ?? aiIndexId,
    { enabled: aiIndex !== undefined }
  );

  return (
    <SettingsSaveBarProvider>
      <div data-test-subj="contextAiIndexSettingsTab">
        <GeneralSection isLoading={isLoading} aiIndex={aiIndex} onSaved={onSaved} />
        {aiIndex && isRunSettingsError && !runSettings && (
          <>
            <EuiSpacer size="xl" />
            <KbnDangerCallout
              title={i18n.translate('xpack.contextEngine.settings.runSettingsLoadError.title', {
                defaultMessage: 'Could not load the budget and run settings',
              })}
              text={
                <p>
                  {i18n.translate('xpack.contextEngine.settings.runSettingsLoadError.body', {
                    defaultMessage:
                      'The Effort and cost settings are not shown, and the status of dreaming below may be out of date. Reload the page to try again.',
                  })}
                </p>
              }
              data-test-subj="contextRunSettingsLoadError"
            />
          </>
        )}
        {aiIndex && (isRunSettingsLoading || runSettings) && (
          <>
            <EuiSpacer size="xl" />
            {runSettings ? (
              <EffortAndCostPanel
                key={aiIndex.id}
                aiIndexId={aiIndex.id}
                runSettings={runSettings}
              />
            ) : (
              <EuiPanel hasBorder paddingSize="l">
                <EuiSkeletonText lines={3} data-test-subj="contextRunSettingsLoading" />
              </EuiPanel>
            )}
          </>
        )}
        {isMemoryEnabled && aiIndex && (
          <>
            <EuiSpacer size="xl" />
            <DreamingPanel key={aiIndex.id} aiIndex={aiIndex} />
          </>
        )}
        <EuiSpacer size="xl" />
        <AutomationsSection
          isLoading={isLoading}
          aiIndex={aiIndex}
          aiIndexId={aiIndexId}
          onSaved={onSaved}
          isUnlocked={isAutomationsUnlocked}
          isContentAboveLoading={isDreamingLoading || isRunSettingsLoading}
        />
        {showSpendPanel && (
          <>
            <EuiSpacer size="xl" />
            <SpendPanel aiIndexId={aiIndex?.id} />
          </>
        )}
        {aiIndex && (
          <>
            <EuiSpacer size="xl" />
            <AdvancedSection aiIndex={aiIndex} indexManagementHref={indexManagementHref} />
          </>
        )}
      </div>
    </SettingsSaveBarProvider>
  );
};
