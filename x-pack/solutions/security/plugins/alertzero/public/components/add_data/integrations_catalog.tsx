/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { AlertZeroStartDependencies } from '../../types';
import { groupIntegrations } from './group_integrations';
import type { IntegrationPackage } from './group_integrations';
import { ConnectEndpointPanel } from './connect_endpoint_panel';
import { BrowseAllTile, IntegrationCard, IntegrationTile } from './integration_card';
import { useSecurityIntegrations } from './use_security_integrations';
import * as i18n from './translations';

const INTEGRATIONS_APP_ID = 'integrations';
const BROWSE_SECURITY_PATH = '/browse/security';
const GRID_GAP = '8px';

export interface IntegrationsCatalogProps {
  /**
   * Called before the catalog leaves the current view (opening an integration, Browse all, or the
   * connection details flyout), so a host such as a modal can close itself first.
   */
  onNavigate?: () => void;
}

type Services = CoreStart & AlertZeroStartDependencies;

const gridCss = (columns: number) => css`
  display: grid;
  grid-template-columns: repeat(${columns}, minmax(0, 1fr));
  gap: ${GRID_GAP};
`;

const SectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <EuiTitle size="xxs">
    <h3>{children}</h3>
  </EuiTitle>
);

/** Security integrations from Fleet, grouped by data source, with search and a Browse all link. */
export const IntegrationsCatalog: React.FC<IntegrationsCatalogProps> = ({ onNavigate }) => {
  const {
    services: { application, http },
  } = useKibana<Services>();
  const { status, packages, refetch } = useSecurityIntegrations();
  const [query, setQuery] = useState('');

  const canBrowse = application.capabilities.navLinks?.[INTEGRATIONS_APP_ID] === true;
  const browseAllUrl = application.getUrlForApp(INTEGRATIONS_APP_ID, {
    path: BROWSE_SECURITY_PATH,
  });

  const { sections, more } = useMemo(() => groupIntegrations(packages, query), [packages, query]);
  const visibleSections = sections.filter((section) => section.packages.length > 0);
  const hasResults = visibleSections.length > 0 || more.length > 0;

  const navigate = useCallback(
    (url: string) => {
      onNavigate?.();
      void application.navigateToUrl(url);
    },
    [application, onNavigate]
  );

  const detailUrl = (pkg: IntegrationPackage): string =>
    application.getUrlForApp(INTEGRATIONS_APP_ID, { path: `/detail/${pkg.name}/overview` });

  const iconUrl = ({ name, version, icons }: IntegrationPackage): string | undefined => {
    const icon = icons?.[0];
    return icon
      ? http.basePath.prepend(`/api/fleet/epm/packages/${name}/${version}${icon.src}`)
      : undefined;
  };

  const renderBody = () => {
    if (status === 'loading') {
      return <EuiSkeletonText lines={6} data-test-subj="alertZeroAddDataLoading" />;
    }

    if (status === 'error') {
      return (
        <KbnDangerCallout
          size="s"
          title={i18n.LOAD_ERROR_TITLE}
          actionProps={{
            primary: {
              children: i18n.LOAD_ERROR_RETRY,
              onClick: refetch,
              'data-test-subj': 'alertZeroAddDataRetry',
            },
          }}
          data-test-subj="alertZeroAddDataError"
        />
      );
    }

    if (status === 'noAccess') {
      return (
        <EuiFlexGroup
          alignItems="center"
          gutterSize="m"
          responsive={false}
          data-test-subj="alertZeroAddDataNoAccess"
        >
          <EuiFlexItem>
            <EuiText size="s" color="subdued">
              <p>{i18n.NO_ACCESS_MESSAGE}</p>
            </EuiText>
          </EuiFlexItem>
          {canBrowse && (
            <EuiFlexItem grow={false}>
              <BrowseAllTile href={browseAllUrl} onNavigate={navigate} />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      );
    }

    if (!hasResults) {
      return (
        <EuiEmptyPrompt
          iconType="magnify"
          titleSize="xs"
          title={<h3>{i18n.NO_RESULTS_TITLE}</h3>}
          body={<p>{i18n.NO_RESULTS_BODY}</p>}
          data-test-subj="alertZeroAddDataEmpty"
        />
      );
    }

    return (
      <EuiFlexGroup direction="column" gutterSize="m">
        {visibleSections.map((section) => (
          <EuiFlexItem key={section.id} data-test-subj={`alertZeroAddDataSection-${section.id}`}>
            <SectionTitle>{i18n.SECTION_TITLES[section.id]}</SectionTitle>
            <EuiSpacer size="s" />
            <div css={gridCss(3)}>
              {section.packages.map((pkg) => (
                <IntegrationCard
                  key={pkg.name}
                  name={pkg.name}
                  title={pkg.title}
                  description={pkg.description}
                  iconUrl={iconUrl(pkg)}
                  href={detailUrl(pkg)}
                  onNavigate={navigate}
                />
              ))}
            </div>
          </EuiFlexItem>
        ))}
        {(more.length > 0 || canBrowse) && (
          <EuiFlexItem data-test-subj="alertZeroAddDataSection-more">
            <SectionTitle>{i18n.MORE_INTEGRATIONS_TITLE}</SectionTitle>
            <EuiSpacer size="s" />
            <div css={gridCss(6)}>
              {more.map((pkg) => (
                <IntegrationTile
                  key={pkg.name}
                  name={pkg.name}
                  title={pkg.title}
                  iconUrl={iconUrl(pkg)}
                  href={detailUrl(pkg)}
                  onNavigate={navigate}
                />
              ))}
              {canBrowse && <BrowseAllTile href={browseAllUrl} onNavigate={navigate} />}
            </div>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  };

  return (
    <div data-test-subj="alertZeroIntegrationsCatalog">
      {status !== 'noAccess' && (
        <>
          <EuiFieldSearch
            compressed
            fullWidth
            isClearable
            incremental
            placeholder={i18n.SEARCH_PLACEHOLDER}
            aria-label={i18n.SEARCH_PLACEHOLDER}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            disabled={status !== 'success'}
            data-test-subj="alertZeroAddDataSearch"
          />
          <EuiSpacer size="m" />
        </>
      )}

      {renderBody()}

      {status !== 'noAccess' && (
        <>
          <EuiSpacer size="xl" />
          <ConnectEndpointPanel onNavigate={onNavigate} />
        </>
      )}
    </div>
  );
};
