/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty, EuiFormRow, EuiSpacer, EuiSwitch, EuiText, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useMutation, useQueryClient } from '@kbn/react-query';
import { RULE_AI_SEARCH_SETTINGS_URL } from '../../../../../common/detection_engine/rule_management/ai_search';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import { useKibana } from '../../../../common/lib/kibana';
import {
  RULE_AI_SEARCH_STATUS_QUERY,
  useRuleAiSearchStatus,
} from '../../../rule_management_ui/components/rules_table/ai_search/use_rule_ai_search_status';

const TITLE = i18n.translate('xpack.securitySolution.rules.aiSearch.settings.title', {
  defaultMessage: 'AI search',
});
const descriptions = {
  unavailable: i18n.translate('xpack.securitySolution.rules.aiSearch.settings.unavailable', {
    defaultMessage: 'AI search requires Elastic Workflows and a supported Elastic embedding model.',
  }),
  off: i18n.translate('xpack.securitySolution.rules.aiSearch.settings.off', {
    defaultMessage:
      'Index rule names, descriptions, tags, and metadata to search installed rules by meaning.',
  }),
  indexing: i18n.translate('xpack.securitySolution.rules.aiSearch.settings.indexing', {
    defaultMessage: 'Indexing installed rules. Keyword search is available while indexing runs.',
  }),
  ready: i18n.translate('xpack.securitySolution.rules.aiSearch.settings.ready', {
    defaultMessage: 'AI search is available on the Installed Rules tab.',
  }),
  error: i18n.translate('xpack.securitySolution.rules.aiSearch.settings.error', {
    defaultMessage: 'Indexing failed. Open Workflows to review the error or run indexing again.',
  }),
};

export const RuleAiSearchSettings = () => {
  const {
    services: { http, application },
  } = useKibana();
  const { addError } = useAppToasts();
  const queryClient = useQueryClient();
  const { data, isLoading } = useRuleAiSearchStatus();
  const status = data?.status ?? 'unavailable';
  const enabled = status === 'indexing' || status === 'ready' || status === 'error';

  const toggle = useMutation(
    async (nextEnabled: boolean) => {
      const { workflowId } = nextEnabled
        ? await http.post<{ workflowId: string }>(RULE_AI_SEARCH_SETTINGS_URL, {
            body: '{}',
            version: '1',
          })
        : { workflowId: data?.workflowId };
      if (!workflowId) return;
      const path = `/api/workflows/workflow/${encodeURIComponent(workflowId)}`;
      await http.put(path, {
        version: '2023-10-31',
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (nextEnabled) {
        await http.post(`${path}/run`, {
          version: '2023-10-31',
          body: JSON.stringify({ inputs: {} }),
        });
      }
    },
    {
      onError: (error: Error) => addError(error, { title: TITLE }),
      onSettled: () => queryClient.invalidateQueries([RULE_AI_SEARCH_STATUS_QUERY]),
    }
  );

  return (
    <>
      <EuiSpacer size="m" />
      <EuiTitle size="xxs">
        <h3>{TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiFormRow helpText={isLoading ? undefined : descriptions[status]}>
        <EuiSwitch
          label={i18n.translate('xpack.securitySolution.rules.aiSearch.settings.enable', {
            defaultMessage: 'Enable AI search',
          })}
          checked={enabled}
          disabled={isLoading || toggle.isLoading || status === 'unavailable'}
          onChange={(event) => toggle.mutate(event.target.checked)}
          data-test-subj="installedRulesAiSearchSettingsSwitch"
        />
      </EuiFormRow>
      {enabled && data?.workflowId && (
        <EuiText size="s">
          <EuiButtonEmpty
            size="xs"
            href={application.getUrlForApp('workflows', {
              path: `/${encodeURIComponent(data.workflowId)}`,
            })}
          >
            {i18n.translate('xpack.securitySolution.rules.aiSearch.settings.viewWorkflow', {
              defaultMessage: 'View indexing workflow',
            })}
          </EuiButtonEmpty>
        </EuiText>
      )}
    </>
  );
};
