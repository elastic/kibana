/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { useLocation } from 'react-router-dom';
import { FormattedMessage } from '@kbn/i18n-react';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { useKibana } from '../../../hooks/use_kibana';
import { WikiActivity } from './activity';
import { WikiHome } from './home';
import { WikiPageView } from './page_view';
import { ServiceView } from './service_view';
import { TeamView } from './team_view';
import { WikiSidebar, type WikiSidebarSelection } from './sidebar';
import { useWikiPages } from './use_wiki';
import type { WikiStatusFilter } from './types';
import { useIsMobile } from '../../../hooks/use_is_mobile';
import { getSplitLayoutStyles } from '../split_layout_styles';

export function WikiTab() {
  const { euiTheme } = useEuiTheme();
  const styles = getSplitLayoutStyles(useIsMobile());
  const { nightshift } = useKibana().services.application.capabilities;
  const { canManage } = getNightshiftCapabilities(nightshift);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<WikiStatusFilter>('all');
  const { search } = useLocation();
  const serviceFromUrl = new URLSearchParams(search).get('service') ?? undefined;
  const teamFromUrl = new URLSearchParams(search).get('team') ?? undefined;
  const [selection, setSelection] = useState<WikiSidebarSelection>(
    serviceFromUrl
      ? { kind: 'service', name: serviceFromUrl }
      : teamFromUrl
        ? { kind: 'team', slug: teamFromUrl }
        : { kind: 'home' }
  );
  // A link to a service (from anywhere in Nightshift) selects it, also when the tab is already open.
  useEffect(() => {
    if (serviceFromUrl) {
      setSelection({ kind: 'service', name: serviceFromUrl });
    }
  }, [serviceFromUrl]);
  useEffect(() => {
    if (teamFromUrl) {
      setSelection({ kind: 'team', slug: teamFromUrl });
    }
  }, [teamFromUrl]);
  const [archiveCount, setArchiveCount] = useState(0);
  const homeTitleRef = useRef<HTMLHeadingElement>(null);
  const { data, isLoading, isError } = useWikiPages();

  // Archiving unmounts the focused page view, so hand focus to the home heading that replaces it.
  useEffect(() => {
    if (archiveCount > 0) {
      homeTitleRef.current?.focus();
    }
  }, [archiveCount]);

  if (isLoading) {
    return <EuiLoadingSpinner size="xl" data-test-subj="nightshiftWikiLoading" />;
  }

  if (isError) {
    return (
      <EuiEmptyPrompt
        iconType="alert"
        title={
          <h2>
            <FormattedMessage
              id="xpack.nightshift.knowledge.wiki.loadErrorTitle"
              defaultMessage="Could not load Wiki"
            />
          </h2>
        }
        body={
          <p>
            <FormattedMessage
              id="xpack.nightshift.knowledge.wiki.loadErrorDescription"
              defaultMessage="The Wiki could not be loaded. Confirm nightshift investigations are enabled and refresh the page."
            />
          </p>
        }
      />
    );
  }

  const pages = data?.pages ?? [];
  const stats = data?.stats ?? { total: 0, established: 0, total_corroborations: 0 };

  return (
    <EuiFlexGroup
      gutterSize="l"
      alignItems="stretch"
      className={styles.group}
      data-test-subj="nightshiftWikiTab"
    >
      <EuiFlexItem grow={false} className={styles.sidebarItem}>
        <EuiPanel hasBorder hasShadow={false} paddingSize="m" className={styles.sidebarPanel}>
          <WikiSidebar
            pages={pages}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            selection={selection}
            onSelect={setSelection}
          />
        </EuiPanel>
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiPanel hasBorder hasShadow={false} paddingSize="none" className={styles.contentPanel}>
          <div
            className={css`
              height: 100%;
              min-height: 0;
              overflow-y: auto;
              padding: ${euiTheme.size.l};
            `}
          >
            {selection.kind === 'home' && (
              <WikiHome
                pages={pages}
                stats={stats}
                onSelectPage={(id) => setSelection({ kind: 'page', id })}
                titleRef={homeTitleRef}
              />
            )}
            {selection.kind === 'activity' && (
              <WikiActivity
                pages={pages}
                onSelectPage={(id) => setSelection({ kind: 'page', id })}
              />
            )}
            {selection.kind === 'service' && (
              <ServiceView
                key={selection.name}
                service={selection.name}
                pages={pages}
                canManage={canManage}
                onSelectPage={(id) => setSelection({ kind: 'page', id })}
              />
            )}
            {selection.kind === 'team' && (
              <TeamView
                key={selection.slug}
                slug={selection.slug}
                pages={pages}
                canManage={canManage}
                onSelectPage={(id) => setSelection({ kind: 'page', id })}
              />
            )}
            {selection.kind === 'page' && (
              <WikiPageView
                key={selection.id}
                pageId={selection.id}
                canManage={canManage}
                onArchived={() => {
                  setSelection({ kind: 'home' });
                  setArchiveCount((count) => count + 1);
                }}
              />
            )}
          </div>
        </EuiPanel>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
