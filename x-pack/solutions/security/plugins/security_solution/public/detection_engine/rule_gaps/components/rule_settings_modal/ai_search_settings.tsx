/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiProgress,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { useMutation, useQueryClient } from '@kbn/react-query';
import {
  RULE_AI_SEARCH_DISABLE_URL,
  RULE_AI_SEARCH_ENABLE_URL,
  RULE_AI_SEARCH_RUN_URL,
  RULE_AI_SEARCH_STALE_COMPARE_MS,
} from '../../../../../common/detection_engine/rule_management/ai_search';
import type {
  RuleAiSearchEnableRequestBody,
  RuleAiSearchRunRequestBody,
  RuleAiSearchStatusResponse,
} from '../../../../../common/detection_engine/rule_management/ai_search';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import { useKibana } from '../../../../common/lib/kibana';
import { ensureRuleSearchServiceAccount } from '../../../rule_management_ui/components/rules_table/ai_search/ensure_rule_search_service_account';
import * as i18n from '../../../rule_management_ui/components/rules_table/ai_search/translations';
import {
  RULE_AI_SEARCH_STATUS_QUERY_KEY,
  useRuleAiSearchStatus,
} from '../../../rule_management_ui/components/rules_table/ai_search/use_rule_ai_search_status';

/** The public Workflows API that switches a workflow on with the privileges of the user. */
const WORKFLOW_URL = (workflowId: string) =>
  `/api/workflows/workflow/${encodeURIComponent(workflowId)}`;
const WORKFLOWS_API_VERSION = '2023-10-31';

/** One line about the state of AI search in the space. */
const getStatusText = (status: RuleAiSearchStatusResponse | undefined): string | undefined => {
  if (!status) {
    return undefined;
  }
  if (!status.enabled) {
    return status.gate.open ? i18n.STATUS_OFF : i18n.GATE_REASON(status.gate.reason);
  }
  if (status.firstCopyComplete) {
    return i18n.STATUS_READY;
  }
  return status.progress
    ? i18n.STATUS_FIRST_COPY(status.progress.indexed, status.progress.total)
    : i18n.STATUS_FIRST_COPY_STARTING;
};

/** Progress of the first copy, and the time of the last complete compare. */
const StatusDetails = ({ status }: { status: RuleAiSearchStatusResponse }) => {
  const { firstCopyComplete, progress, lastCompareAt } = status;
  const isStale =
    lastCompareAt != null &&
    Date.now() - new Date(lastCompareAt).getTime() > RULE_AI_SEARCH_STALE_COMPARE_MS;
  return (
    <>
      {!firstCopyComplete && progress && (
        <EuiProgress
          value={progress.indexed}
          max={Math.max(progress.total, 1)}
          size="s"
          data-test-subj="ruleAiSearchProgress"
        />
      )}
      {lastCompareAt && (
        <EuiText
          size="s"
          color={isStale ? 'warning' : 'subdued'}
          data-test-subj="ruleAiSearchLastCompare"
        >
          <p>
            <FormattedMessage
              id="xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastCompareTime"
              defaultMessage="Last complete compare with the rules: {time}."
              values={{ time: <FormattedRelativePreferenceDate value={lastCompareAt} /> }}
            />
            {isStale && ` ${i18n.LAST_COMPARE_STALE}`}
          </p>
        </EuiText>
      )}
    </>
  );
};

/** The AI search panel of the rule settings. Its switch and button apply immediately. */
export const RuleAiSearchSettings = () => {
  const {
    services: { http, application, security },
  } = useKibana();
  const { addError } = useAppToasts();
  const queryClient = useQueryClient();
  const { data: status, isLoading } = useRuleAiSearchStatus();
  const refreshStatus = () => queryClient.invalidateQueries([RULE_AI_SEARCH_STATUS_QUERY_KEY]);

  const toggle = useMutation(
    async (turnOn: boolean) => {
      if (!turnOn) {
        await http.post(RULE_AI_SEARCH_DISABLE_URL, { version: '1', body: '{}' });
        return;
      }
      // 1. The service account, created with the privileges of the user when it is missing.
      const serviceAccountId = await ensureRuleSearchServiceAccount(http, security.serviceAccounts);
      // 2. Install the workflow of the space, bound to the account.
      const enableBody: RuleAiSearchEnableRequestBody = { serviceAccountId };
      const { workflowId } = await http.post<{ workflowId: string }>(RULE_AI_SEARCH_ENABLE_URL, {
        version: '1',
        body: JSON.stringify(enableBody),
      });
      // 3. Turn the workflow on.
      await http.put(WORKFLOW_URL(workflowId), {
        version: WORKFLOWS_API_VERSION,
        body: JSON.stringify({ enabled: true }),
      });
      // 4. Start the first copy now, not at the next schedule.
      const runBody: RuleAiSearchRunRequestBody = {};
      await http.post(RULE_AI_SEARCH_RUN_URL, { version: '1', body: JSON.stringify(runBody) });
    },
    {
      onError: (error: Error, turnOn) =>
        addError(error, { title: turnOn ? i18n.ENABLE_ERROR : i18n.DISABLE_ERROR }),
      onSettled: refreshStatus,
    }
  );

  const rebuild = useMutation(
    async () => {
      const runBody: RuleAiSearchRunRequestBody = { rebuild: true };
      await http.post(RULE_AI_SEARCH_RUN_URL, { version: '1', body: JSON.stringify(runBody) });
    },
    {
      onError: (error: Error) => addError(error, { title: i18n.REBUILD_ERROR }),
      onSettled: refreshStatus,
    }
  );

  const enabled = status?.enabled === true;
  const gateOpen = status?.gate.open === true;
  const isBusy = isLoading || toggle.isLoading || rebuild.isLoading;
  const statusText = getStatusText(status);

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
      <EuiFormRow>
        <EuiSwitch
          label={i18n.SETTINGS_SWITCH_LABEL}
          checked={enabled}
          // Turning off stays possible when the gate closes, for example after a license change.
          disabled={isBusy || (!gateOpen && !enabled)}
          onChange={(event) => toggle.mutate(event.target.checked)}
          data-test-subj="ruleAiSearchSwitch"
        />
      </EuiFormRow>
      {statusText && (
        <EuiText size="s" data-test-subj="ruleAiSearchStatus">
          <p>{statusText}</p>
        </EuiText>
      )}
      {enabled && status && <StatusDetails status={status} />}
      {enabled && status && (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                onClick={() => rebuild.mutate()}
                isLoading={rebuild.isLoading}
                isDisabled={isBusy || !gateOpen}
                data-test-subj="ruleAiSearchRebuild"
              >
                {i18n.REBUILD_BUTTON}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiLink
                href={application.getUrlForApp('workflows', {
                  path: `/${encodeURIComponent(status.workflowId)}`,
                })}
                target="_blank"
              >
                {i18n.VIEW_WORKFLOW}
              </EuiLink>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="subdued">
            <p>{i18n.REBUILD_HELP}</p>
          </EuiText>
        </>
      )}
      <EuiSpacer size="m" />
    </div>
  );
};
