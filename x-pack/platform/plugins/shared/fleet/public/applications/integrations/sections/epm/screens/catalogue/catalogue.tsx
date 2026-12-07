/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiCard,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGrid,
  EuiFlexItem,
  EuiSkeletonText,
  EuiSpacer,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import { CardIcon } from '../../../../../../components/package_icon';
import { useAuthz, useGetSettingsQuery, useLocalSearch } from '../../../../hooks';
import { NoEprCallout } from '../../components/no_epr_callout';
import { useAvailablePackages } from '../home/hooks/use_available_packages';
import type { IntegrationCardItem } from '../home';
import type { AddIntegrationModalProps } from '../../../../add_integration_modal/types';
import type { DeploymentMode } from '../../../../../../../common/services/agentless_policy_helper';

// Card ids are prefixed by their source (`epr:`): name the card by package and integration instead.
const getCardTestSubj = ({ name, integration }: IntegrationCardItem): string =>
  integration ? `${name}-${integration}` : name;

export type CatalogueProps = Pick<
  AddIntegrationModalProps,
  'initialSearch' | 'presetFilters' | 'allowedDeploymentModes' | 'onSelect'
>;

/**
 * A searchable grid of the integrations a host can add, for the Add integration modal. Clicking a
 * card reports the selection to the host instead of navigating.
 */
export const Catalogue: React.FC<CatalogueProps> = ({
  initialSearch = '',
  presetFilters,
  allowedDeploymentModes,
  onSelect,
}) => {
  const [searchTerm, setSearchTerm] = useState(initialSearch);

  const authz = useAuthz();
  const { data: settings } = useGetSettingsQuery({ enabled: authz.fleet.readSettings });
  const prereleaseIntegrationsEnabled = settings?.item.prerelease_integrations_enabled ?? false;

  // Hosts often pass a new array on every render: rebuild it only when the modes change, so the
  // cards aren't recomputed each time.
  const allowedDeploymentModesKey = allowedDeploymentModes?.join(',');
  const stableAllowedDeploymentModes = useMemo(
    () =>
      allowedDeploymentModesKey === undefined
        ? undefined
        : allowedDeploymentModesKey
            .split(',')
            .filter((mode): mode is DeploymentMode => mode === 'default' || mode === 'agentless'),
    [allowedDeploymentModesKey]
  );

  const { filteredCards, isLoadingAllPackages, eprPackageLoadingError } = useAvailablePackages({
    prereleaseIntegrationsEnabled,
    enableCollectionGrouping: false,
    includeCustomIntegrations: false,
    enableOnboardingOverride: false,
    allowedDeploymentModes: stableAllowedDeploymentModes,
  });

  const presetCategories = presetFilters?.categories;
  const presetCards = useMemo(
    () =>
      presetCategories && presetCategories.length > 0
        ? filteredCards.filter(({ categories }) =>
            categories.some((category) => presetCategories.includes(category))
          )
        : filteredCards,
    [filteredCards, presetCategories]
  );

  const localSearch = useLocalSearch(presetCards, isLoadingAllPackages);
  const cards = useMemo(() => {
    if (!localSearch || searchTerm.trim() === '') {
      return presetCards;
    }
    const matchingIds = new Set(localSearch.search(searchTerm).map(({ id }) => id));
    return presetCards.filter(({ id }) => matchingIds.has(id));
  }, [localSearch, presetCards, searchTerm]);

  const onCardClick = ({ name, version, integration }: IntegrationCardItem) =>
    onSelect({ pkgName: name, pkgVersion: version, ...(integration ? { integration } : {}) });

  if (eprPackageLoadingError) {
    return <NoEprCallout statusCode={eprPackageLoadingError.statusCode} />;
  }

  return (
    <>
      <EuiFieldSearch
        fullWidth
        autoFocus
        value={searchTerm}
        onChange={(event) => setSearchTerm(event.target.value)}
        placeholder={i18n.translate('xpack.fleet.addIntegrationModal.catalogue.searchPlaceholder', {
          defaultMessage: 'Search for integrations',
        })}
        aria-label={i18n.translate('xpack.fleet.addIntegrationModal.catalogue.searchAriaLabel', {
          defaultMessage: 'Search for integrations',
        })}
        data-test-subj="fleetCatalogueSearch"
      />
      <EuiSpacer size="m" />
      {isLoadingAllPackages ? (
        <EuiSkeletonText lines={6} data-test-subj="fleetCatalogueLoading" />
      ) : cards.length === 0 ? (
        <EuiEmptyPrompt
          iconType="magnify"
          titleSize="xs"
          title={
            <h3>
              <FormattedMessage
                id="xpack.fleet.addIntegrationModal.catalogue.emptyTitle"
                defaultMessage="No integrations found"
              />
            </h3>
          }
          data-test-subj="fleetCatalogueEmpty"
        />
      ) : (
        <EuiFlexGrid columns={3} gutterSize="m" data-test-subj="fleetCatalogueGrid">
          {cards.map((card) => (
            <EuiFlexItem key={card.id}>
              <EuiCard
                layout="horizontal"
                hasBorder
                titleSize="xs"
                title={card.title}
                description={card.description}
                icon={
                  <CardIcon
                    icons={card.icons}
                    packageName={card.name}
                    integrationName={card.integration}
                    version={card.version}
                    size="xl"
                  />
                }
                onClick={() => onCardClick(card)}
                data-test-subj={`fleetCatalogueCard-${getCardTestSubj(card)}`}
              />
            </EuiFlexItem>
          ))}
        </EuiFlexGrid>
      )}
    </>
  );
};
