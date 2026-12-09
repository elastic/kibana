/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHealth,
  EuiProgress,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { RULE_AI_SEARCH_STALE_SYNC_MS } from '../../../../../common/detection_engine/rule_management/ai_search';
import type { GetRuleAiSearchStatusResponse } from '../../../../../common/api/detection_engine/rule_management';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import { useRuleAiSearchStatusQuery } from '../../../rule_management/api/hooks/use_rule_ai_search_status_query';
import { useRunRuleAiSearchMutation } from '../../../rule_management/api/hooks/use_run_rule_ai_search_mutation';
import { useToggleRuleAiSearchMutation } from '../../../rule_management/api/hooks/use_toggle_rule_ai_search_mutation';
import { GATE_REASONS } from '../rules_table/ai_search/translations';
import * as i18n from './translations';

export const useRuleAiSearchSetting = () => {
  const { data: status } = useRuleAiSearchStatusQuery();
  const { mutateAsync, isLoading: isSaving } = useToggleRuleAiSearchMutation();
  const [draft, setDraft] = useState<boolean>();
  const savedOn = status?.enabled === true;

  const save = useCallback(async () => {
    if (draft !== undefined && draft !== savedOn) {
      await mutateAsync(draft);
    }
  }, [draft, savedOn, mutateAsync]);

  return { status, checked: draft ?? savedOn, setChecked: setDraft, isSaving, save };
};

const RuleAiSearchStatus = ({ status }: { status: GetRuleAiSearchStatusResponse }) => {
  const { addError } = useAppToasts();
  const rebuild = useRunRuleAiSearchMutation({
    onError: (error) => addError(error, { title: i18n.REBUILD_ERROR }),
  });

  if (!status.first_sync_complete) {
    return (
      <div data-test-subj="ruleAiSearchIndexing">
        <EuiText size="xs" color="subdued">
          {i18n.INDEXING}
        </EuiText>
        <EuiSpacer size="xs" />
        <EuiProgress size="xs" color="primary" />
      </div>
    );
  }

  const lastSyncAt = status.last_sync_at;
  const isStale =
    lastSyncAt != null &&
    Date.now() - new Date(lastSyncAt).getTime() > RULE_AI_SEARCH_STALE_SYNC_MS;
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj="ruleAiSearchReady"
    >
      <EuiFlexItem grow={false}>
        <EuiHealth color="success">{i18n.READY}</EuiHealth>
      </EuiFlexItem>
      {lastSyncAt && (
        <EuiFlexItem grow={false}>
          <EuiText
            size="xs"
            color={isStale ? 'warning' : 'subdued'}
            data-test-subj="ruleAiSearchLastSync"
          >
            <FormattedMessage
              id="xpack.securitySolution.detectionEngine.rules.aiSearch.settings.updated"
              defaultMessage="Updated {time}"
              values={{ time: <FormattedRelativePreferenceDate value={lastSyncAt} /> }}
            />
          </EuiText>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiToolTip content={i18n.REBUILD_TOOLTIP}>
          <EuiButtonEmpty
            size="xs"
            iconType="refresh"
            onClick={() => rebuild.mutate({ rebuild: true })}
            isLoading={rebuild.isLoading}
            isDisabled={!status.gate.open}
            data-test-subj="ruleAiSearchRebuild"
          >
            {i18n.REBUILD_BUTTON}
          </EuiButtonEmpty>
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

interface RuleAiSearchSettingsProps {
  status: GetRuleAiSearchStatusResponse | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  isDisabled: boolean;
}

export const RuleAiSearchSettings = ({
  status,
  checked,
  onChange,
  isDisabled,
}: RuleAiSearchSettingsProps) => {
  const gateReason = status?.gate.reason;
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
        helpText={gateReason ? GATE_REASONS[gateReason] : undefined}
        data-test-subj="ruleAiSearchSwitchRow"
      >
        <EuiSwitch
          label={i18n.SETTINGS_SWITCH_LABEL}
          checked={checked}
          // Turning off stays possible when the gate closes, for example after a license change.
          disabled={isDisabled || !status || (gateReason != null && !checked)}
          onChange={(event) => onChange(event.target.checked)}
          data-test-subj="ruleAiSearchSwitch"
        />
      </EuiFormRow>
      {checked && status?.enabled && (
        <>
          <EuiSpacer size="s" />
          <RuleAiSearchStatus status={status} />
        </>
      )}
      <EuiSpacer size="m" />
    </div>
  );
};
