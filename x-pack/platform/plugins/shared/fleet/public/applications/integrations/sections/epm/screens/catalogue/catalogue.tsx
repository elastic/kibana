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
import { KbnWarningCallout } from '@kbn/ui-callout';

import { CardIcon } from '../../../../../../components/package_icon';
import { hasSearchWords, useAuthz, useGetSettingsQuery, useLocalSearch } from '../../../../hooks';
import { NoEprCallout } from '../../components/no_epr_callout';
import { useAvailablePackages } from '../home/hooks/use_available_packages';
import type { IntegrationCardItem } from '../home';
import type { AddIntegrationModalProps } from '../../../../add_integration_modal/types';
import type { IntegrationDeploymentMode } from '../../../../../../../common/services/agentless_policy_helper';

// Card ids are prefixed by their source (`epr:`): name the card by package and integration instead.
const getCardTestSubj = ({ name, integration }: IntegrationCardItem): string =>
  integration ? `${name}-${integration}` : name;

const isDeploymentMode = (value: string): value is IntegrationDeploymentMode =>
  value === 'default' || value === 'agentless';

const parseStrings = (json: string): string[] => {
  const parsed: unknown = JSON.parse(json);
  return Array.isArray(parsed)
    ? parsed.filter((value): value is string => typeof value === 'string')
    : [];
};

/**
 * Hosts often pass arrays inline, so a new one on every render: return the same array until its
 * values change, so the cards and the search index aren't rebuilt on each host render. The array
 * is rebuilt from its key, rather than memoising `values` itself, to satisfy
 * `react-hooks/exhaustive-deps`.
 */
const useStableStrings = (values: readonly string[] | undefined): string[] | undefined => {
  const key = values === undefined ? undefined : JSON.stringify(values);
  return useMemo(() => (key === undefined ? undefined : parseStrings(key)), [key]);
};

export type CatalogueProps = Pick<
  AddIntegrationModalProps,
  'initialSearch' | 'presetFilters' | 'allowedDeploymentModes' | 'onSelect'
>;

/**
 * A searchable grid of the integrations a host can add, for the Add integration modal. Clicking a
 * card reports the selection to the host instead of navigating.
 *
 * Waits for Fleet settings first, as the Integrations app does, so packages are fetched once with
 * the right prerelease setting.
 */
export const Catalogue: React.FC<CatalogueProps> = (props) => {
  const authz = useAuthz();
  const isAuthorizedToFetchSettings = authz.fleet.readSettings;
  const { data: settings, isFetched: isSettingsFetched } = useGetSettingsQuery({
    enabled: isAuthorizedToFetchSettings,
  });

  if (isAuthorizedToFetchSettings && !isSettingsFetched) {
    return <EuiSkeletonText lines={6} data-test-subj="fleetCatalogueLoading" />;
  }

  return (
    <CatalogueContent
      {...props}
      canInstall={authz.integrations.installPackages}
      prereleaseIntegrationsEnabled={settings?.item.prerelease_integrations_enabled ?? false}
    />
  );
};

const CatalogueContent: React.FC<
  CatalogueProps & { prereleaseIntegrationsEnabled: boolean; canInstall: boolean }
> = ({
  initialSearch = '',
  presetFilters,
  allowedDeploymentModes,
  onSelect,
  prereleaseIntegrationsEnabled,
  canInstall,
}) => {
  const [searchTerm, setSearchTerm] = useState(initialSearch);

  const stableModes = useStableStrings(allowedDeploymentModes);
  const stableAllowedDeploymentModes = useMemo(
    () => stableModes?.filter(isDeploymentMode),
    [stableModes]
  );
  const presetCategories = useStableStrings(presetFilters?.categories);

  const { filteredCards, isLoadingAllPackages, eprPackageLoadingError } = useAvailablePackages({
    prereleaseIntegrationsEnabled,
    enableCollectionGrouping: false,
    includeCustomIntegrations: false,
    enableOnboardingOverride: false,
    includeCategories: false,
    allowedDeploymentModes: stableAllowedDeploymentModes,
  });

  // Deprecated integrations and content packs are hidden, as on the Integrations browse page by
  // default.
  const visibleCards = useMemo(
    () =>
      filteredCards.filter(
        ({ isDeprecated, type, categories }) =>
          !isDeprecated &&
          type !== 'content' &&
          (!presetCategories ||
            presetCategories.length === 0 ||
            categories.some((category) => presetCategories.includes(category)))
      ),
    [filteredCards, presetCategories]
  );

  const localSearch = useLocalSearch(visibleCards, isLoadingAllPackages);
  const cards = useMemo(() => {
    if (!localSearch || !hasSearchWords(searchTerm)) {
      return visibleCards;
    }
    const matchingIds = new Set(localSearch.search(searchTerm).map(({ id }) => id));
    return visibleCards.filter(({ id }) => matchingIds.has(id));
  }, [localSearch, visibleCards, searchTerm]);

  const onCardClick = ({ name, version, integration }: IntegrationCardItem) => {
    // Cards are disabled without the privilege, this guards the selection all the same.
    if (!canInstall) {
      return;
    }
    onSelect({ pkgName: name, pkgVersion: version, ...(integration ? { integration } : {}) });
  };

  if (eprPackageLoadingError) {
    return <NoEprCallout statusCode={eprPackageLoadingError.statusCode} />;
  }

  return (
    <>
      {!canInstall && (
        <>
          <KbnWarningCallout
            announceOnMount
            data-test-subj="fleetCatalogueReadOnlyCallout"
            title={i18n.translate('xpack.fleet.addIntegrationModal.catalogue.readOnlyTitle', {
              defaultMessage: 'Permission required',
            })}
            text={i18n.translate('xpack.fleet.addIntegrationModal.catalogue.readOnlyText', {
              defaultMessage:
                'You can browse integrations, but you do not have permission to add them. Contact your administrator.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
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
                isDisabled={!canInstall}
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
