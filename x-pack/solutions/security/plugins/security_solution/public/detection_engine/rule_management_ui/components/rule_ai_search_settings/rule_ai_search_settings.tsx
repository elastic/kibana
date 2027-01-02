/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHealth,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import type { EuiDescriptionListProps } from '@elastic/eui';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { GetRuleAiSearchStatusResponse } from '../../../../../common/api/detection_engine/rule_management';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import type { useRuleAiSearchSetting } from './use_rule_ai_search_setting';
import * as i18n from './translations';

const MAX_FAILED_RULES_SHOWN = 5;

const RuleAiSearchStatus = ({ status }: { status: GetRuleAiSearchStatusResponse }) => {
  if (status.state === 'ready' && !status.sync_in_progress) {
    return (
      <EuiHealth color="success" data-test-subj="ruleAiSearchReady">
        {i18n.READY}
      </EuiHealth>
    );
  }
  if (status.state === 'error') {
    return (
      <EuiHealth
        color="danger"
        data-test-subj={
          status.first_sync_failed ? 'ruleAiSearchIndexingFailed' : 'ruleAiSearchError'
        }
      >
        {status.first_sync_failed ? i18n.INDEXING_FAILED : i18n.SYNC_FAILED}
      </EuiHealth>
    );
  }
  const syncing = status.state === 'ready';
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj={syncing ? 'ruleAiSearchSyncing' : 'ruleAiSearchIndexing'}
    >
      <EuiFlexItem grow={false}>
        <EuiLoadingSpinner size="s" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s">{syncing ? i18n.SYNCING : i18n.INDEXING}</EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const buildStatusItems = ({
  enabled_by: enabledBy,
  last_run: lastRun,
  full_sync: fullSync,
  next_run_at: nextRunAt,
}: GetRuleAiSearchStatusResponse) => {
  const items: EuiDescriptionListProps['listItems'] = [];
  if (enabledBy) {
    items.push({ title: i18n.ENABLED_BY, description: enabledBy });
  }
  if (lastRun) {
    items.push({
      title: i18n.LAST_SYNC,
      description: (
        <>
          <FormattedRelativePreferenceDate value={lastRun.started_at} />
          {', '}
          {i18n.lastSyncDetails(lastRun)}
        </>
      ),
    });
  }
  if (lastRun?.error) {
    items.push({ title: i18n.LAST_SYNC_ERROR, description: lastRun.error });
  }
  if (fullSync) {
    items.push({ title: i18n.FULL_SYNC, description: i18n.fullSyncProgress(fullSync.rules_read) });
  }
  if (nextRunAt) {
    items.push({
      title: i18n.NEXT_SYNC,
      description: <FormattedRelativePreferenceDate value={nextRunAt} />,
    });
  }
  return items;
};

type RuleAiSearchSettingsProps = ReturnType<typeof useRuleAiSearchSetting>['settingsProps'];

export const RuleAiSearchSettings = ({
  isShown,
  hasStatusError,
  status,
  checked,
  onChange,
  onSyncNow,
  isSyncing,
  isDisabled,
}: RuleAiSearchSettingsProps) => {
  if (!isShown) {
    return null;
  }
  if (hasStatusError) {
    return <KbnWarningCallout size="s" title={i18n.STATUS_LOAD_FAILED} />;
  }
  const syncNowButton = (
    <EuiButton
      size="s"
      iconType="refresh"
      onClick={onSyncNow}
      isLoading={isSyncing}
      isDisabled={isDisabled || status?.sync_in_progress || status?.unavailable_reason != null}
      data-test-subj="ruleAiSearchSyncNow"
    >
      {i18n.SYNC_NOW}
    </EuiButton>
  );
  return (
    <div data-test-subj="ruleAiSearchSettings">
      <EuiSpacer size="m" />
      <EuiTitle size="xxs">
        <h3>{i18n.SETTINGS_TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued">
        <p>{i18n.SETTINGS_DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFormRow
        helpText={
          status?.unavailable_reason
            ? i18n.UNAVAILABLE_REASONS[status.unavailable_reason]
            : undefined
        }
        data-test-subj="ruleAiSearchSwitchRow"
      >
        <EuiSwitch
          label={i18n.SETTINGS_SWITCH_LABEL}
          checked={checked}
          // Turning off stays possible when AI search cannot run, for example after a license change.
          disabled={isDisabled || !status || (status.unavailable_reason != null && !status.enabled)}
          onChange={(event) => onChange(event.target.checked)}
          data-test-subj="ruleAiSearchSwitch"
        />
      </EuiFormRow>
      {checked && status?.enabled && (
        <div data-test-subj="ruleAiSearchStatus">
          <EuiSpacer size="s" />
          <RuleAiSearchStatus status={status} />
          <EuiSpacer size="s" />
          <EuiDescriptionList
            compressed
            type="responsiveColumn"
            listItems={buildStatusItems(status)}
            data-test-subj="ruleAiSearchStatusDetails"
          />
          {status.failed_rules.length > 0 && (
            <>
              <EuiSpacer size="s" />
              <KbnWarningCallout
                size="s"
                title={i18n.failedRulesTitle(status.failed_rules.length)}
                data-test-subj="ruleAiSearchFailedRules"
              >
                <ul>
                  {status.failed_rules.slice(0, MAX_FAILED_RULES_SHOWN).map((rule) => (
                    <li key={rule.id}>{i18n.failedRule(rule)}</li>
                  ))}
                </ul>
              </KbnWarningCallout>
            </>
          )}
          <EuiSpacer size="s" />
          {status.sync_in_progress ? (
            <EuiToolTip content={i18n.SYNC_IN_PROGRESS}>{syncNowButton}</EuiToolTip>
          ) : (
            syncNowButton
          )}
        </div>
      )}
      <EuiSpacer size="m" />
    </div>
  );
};
