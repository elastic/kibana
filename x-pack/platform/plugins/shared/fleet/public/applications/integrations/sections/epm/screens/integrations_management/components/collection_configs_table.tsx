/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiBasicTable, EuiLink, EuiText, type EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';

import { AGENTS_PREFIX } from '../../../../../../../../common/constants';
import { buildPolicyBaseIdsWithFallbackKuery } from '../../../../../../../../common/services';
import { useAuthz, useLink } from '../../../../../../../hooks';
import type { IntegrationRow } from '../hooks/use_integration_rows';
import { useCollectionConfigs, type CollectionConfigRow } from '../hooks/use_collection_configs';

const EMPTY_CELL = '-';

const METHOD_LABELS = {
  agent: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.agentMethod', {
    defaultMessage: 'Fleet-managed agent',
  }),
  agentless: i18n.translate(
    'xpack.fleet.integrationsManagement.collectionConfigs.agentlessMethod',
    { defaultMessage: 'Agentless' }
  ),
};

/** The collection configs of one integration, shown when its row is expanded. */
export const CollectionConfigsTable: React.FunctionComponent<{ integration: IntegrationRow }> = ({
  integration,
}) => {
  const { getHref } = useLink();
  const authz = useAuthz();
  const { data, isLoading, error } = useCollectionConfigs(
    integration.id,
    integration.packages.map(({ name }) => name),
    { enabled: authz.integrations.readIntegrationPolicies }
  );

  if (error) {
    return (
      <KbnDangerCallout
        announceOnMount
        size="s"
        title={i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.loadError', {
          defaultMessage: 'Could not load the collection configs',
        })}
      />
    );
  }

  const columns: Array<EuiBasicTableColumn<CollectionConfigRow>> = [
    {
      field: 'name',
      name: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.nameColumn', {
        defaultMessage: 'Collection config',
      }),
      // Edit reopens the install wizard (ingest-dev#11037). Until then, the policy editor.
      render: (name: string, item: CollectionConfigRow) => (
        <EuiLink href={getHref('integration_policy_edit', { packagePolicyId: item.id })}>
          {name}
        </EuiLink>
      ),
    },
    {
      field: 'methods',
      name: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.methodsColumn', {
        defaultMessage: 'Collection methods',
      }),
      render: (methods: CollectionConfigRow['methods']) =>
        methods.map((method) => (
          <EuiBadge key={method} color="hollow">
            {METHOD_LABELS[method]}
          </EuiBadge>
        )),
    },
    {
      field: 'namespace',
      name: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.namespaceColumn', {
        defaultMessage: 'Namespace',
      }),
      render: (namespace?: string) => namespace || EMPTY_CELL,
    },
    {
      field: 'packageVersions',
      name: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.versionColumn', {
        defaultMessage: 'Version',
      }),
      render: (versions: CollectionConfigRow['packageVersions']) =>
        versions
          .map(({ name, version }) =>
            integration.packages.length > 1 ? `${name} ${version}` : version
          )
          .join(', ') || EMPTY_CELL,
    },
    {
      field: 'agentCount',
      name: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.agentsColumn', {
        defaultMessage: 'Agents',
      }),
      render: (agentCount: number, item: CollectionConfigRow) => {
        if (!agentCount) return EMPTY_CELL;
        if (!authz.fleet.readAgents || !item.methods.includes('agent')) return agentCount;
        const kuery = buildPolicyBaseIdsWithFallbackKuery(
          item.agentPolicyIds,
          `${AGENTS_PREFIX}.policy_base_id`,
          `${AGENTS_PREFIX}.policy_id`
        );
        return <EuiLink href={getHref('agent_list', { kuery })}>{agentCount}</EuiLink>;
      },
    },
    {
      field: 'updatedAt',
      name: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.updatedColumn', {
        defaultMessage: 'Last updated',
      }),
      render: (updatedAt: string) => <FormattedRelative value={new Date(updatedAt)} />,
    },
  ];

  return (
    <div css={{ width: '100%' }}>
      {data?.items.length === 0 ? (
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.fleet.integrationsManagement.collectionConfigs.none', {
            defaultMessage: 'No collection configs. This integration only has content installed.',
          })}
        </EuiText>
      ) : (
        <EuiBasicTable
          compressed
          loading={isLoading}
          items={data?.items ?? []}
          itemId="id"
          columns={columns}
          tableCaption={i18n.translate(
            'xpack.fleet.integrationsManagement.collectionConfigs.caption',
            {
              defaultMessage: 'Collection configs of {integration}',
              values: { integration: integration.title },
            }
          )}
          data-test-subj={`collectionConfigsTable.${integration.id}`}
        />
      )}
    </div>
  );
};
