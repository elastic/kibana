/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import type { CriteriaWithPagination, EuiBasicTableColumn } from '@elastic/eui';
import { EuiBasicTable, EuiLink, EuiSpacer, EuiText } from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';

import { removeVersionSuffixFromPolicyId } from '../../../../../../../../common/services/version_specific_policies_utils';
import type { Agent, AgentPolicy } from '../../../../../types';
import { sendGetAgentsForRq, useLink } from '../../../../../hooks';
import { SO_SEARCH_LIMIT } from '../../../../../constants';
import { AgentHealth } from '../../../components';
import { getSortFieldForAPI } from '../../hooks/use_fetch_agents_data';

const REFRESH_INTERVAL_MS = 30000;
const PAGE_SIZE_OPTIONS = [10, 20, 50];

/**
 * The agents of one version group. Agents are only loaded while the group is open.
 */
export const PatchAgentsTable: React.FC<{
  kuery: string;
  isOpen: boolean;
  showInactive: boolean;
  showAgentless: boolean;
  agentPoliciesIndexedById: Record<string, AgentPolicy>;
}> = ({ kuery, isOpen, showInactive, showAgentless, agentPoliciesIndexedById }) => {
  const { getHref } = useLink();
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(20);

  const { data, isFetching } = useQuery(
    ['agent-version-group-agents', kuery, showInactive, showAgentless, pageIndex, pageSize],
    () =>
      sendGetAgentsForRq({
        kuery,
        page: pageIndex + 1,
        perPage: pageSize,
        showInactive,
        showAgentless,
        sortField: getSortFieldForAPI('local_metadata.host.hostname'),
        sortOrder: 'asc',
      }),
    { enabled: isOpen, keepPreviousData: true, refetchInterval: REFRESH_INTERVAL_MS }
  );

  const onTableChange = useCallback(({ page }: CriteriaWithPagination<Agent>) => {
    setPageIndex(page.index);
    setPageSize(page.size);
  }, []);

  const columns: Array<EuiBasicTableColumn<Agent>> = useMemo(
    () => [
      {
        name: i18n.translate('xpack.fleet.agentList.versionView.hostColumn', {
          defaultMessage: 'Host',
        }),
        render: (agent: Agent) => (
          <EuiLink href={getHref('agent_details', { agentId: agent.id })}>
            {agent.local_metadata?.host?.hostname ?? agent.id}
          </EuiLink>
        ),
      },
      {
        name: i18n.translate('xpack.fleet.agentList.versionView.statusColumn', {
          defaultMessage: 'Status',
        }),
        render: (agent: Agent) => <AgentHealth agent={agent} />,
      },
      {
        name: i18n.translate('xpack.fleet.agentList.versionView.policyColumn', {
          defaultMessage: 'Agent policy',
        }),
        truncateText: true,
        render: (agent: Agent) => {
          if (!agent.policy_id) return null;
          const policyId = removeVersionSuffixFromPolicyId(agent.policy_id);
          return agentPoliciesIndexedById[policyId]?.name ?? policyId;
        },
      },
      {
        name: i18n.translate('xpack.fleet.agentList.versionView.versionColumn', {
          defaultMessage: 'Version',
        }),
        render: (agent: Agent) => agent.local_metadata?.elastic?.agent?.version ?? '-',
      },
      {
        name: i18n.translate('xpack.fleet.agentList.versionView.lastActivityColumn', {
          defaultMessage: 'Last activity',
        }),
        render: (agent: Agent) =>
          agent.last_checkin ? <FormattedRelative value={new Date(agent.last_checkin)} /> : '-',
      },
    ],
    [getHref, agentPoliciesIndexedById]
  );

  const total = data?.total ?? 0;

  return (
    <>
      <EuiBasicTable
        tableCaption={i18n.translate('xpack.fleet.agentList.versionView.tableCaption', {
          defaultMessage: 'Agents of this version',
        })}
        data-test-subj="agentVersionGroupTable"
        items={data?.items ?? []}
        columns={columns}
        loading={isFetching}
        pagination={{
          pageIndex,
          pageSize,
          totalItemCount: Math.min(total, SO_SEARCH_LIMIT),
          pageSizeOptions: PAGE_SIZE_OPTIONS,
        }}
        onChange={onTableChange}
      />
      {total > SO_SEARCH_LIMIT && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued" data-test-subj="agentVersionGroupTableLimit">
            <FormattedMessage
              id="xpack.fleet.agentList.versionView.tableLimitNote"
              defaultMessage="Showing the first {limit} agents of {total}. Use Show in list and the filters to narrow the list."
              values={{ limit: SO_SEARCH_LIMIT.toLocaleString(), total: total.toLocaleString() }}
            />
          </EuiText>
        </>
      )}
    </>
  );
};
