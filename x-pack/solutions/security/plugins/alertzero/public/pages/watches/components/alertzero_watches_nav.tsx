/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import {
  EuiListGroup,
  EuiListGroupItem,
  EuiSkeletonText,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { useHistory } from 'react-router-dom';
import {
  compareWatchesForDisplay,
  SYSTEM_SECURITY_WATCH_OFFICER_ID,
  type Watch,
} from '@kbn/alertzero-common';
import { ALERTZERO_WATCHES_SUBNAV_WIDTH } from '../../../components/layout/constants';
// Shared with the deep-link registry, which is page-load critical — see the note on their definition.
import { useWatches } from '../../../hooks/use_watches_api';
import { BRAND_TITLE } from '../../../components/app_chrome/translations';
import * as i18n from '../translations';
import { WatchesPageSavedViews } from './watches_page_saved_views';

/**
 * Either a watch id or one of the global section ids above. Not a closed union: the watch list is
 * data, so the nav cannot know the ids ahead of time.
 */
export type WatchesSectionId = string;

/** `active` value for the Investigations queue, which is not a watch. */
export const INVESTIGATIONS_SECTION_ID = 'investigations';

/** Matches unexported `COMPACT_MIN_HEIGHT_PX` in `@kbn/ui-app-header`. */
const NAV_HEADER_HEIGHT_PX = 48;

interface AlertZeroWatchesNavProps {
  active: WatchesSectionId;
  /** Replaces the saved views section, which opens a view on the Investigations queue. */
  children?: React.ReactNode;
}

export const AlertZeroWatchesNav: React.FC<AlertZeroWatchesNavProps> = ({ active, children }) => {
  const { euiTheme } = useEuiTheme();
  const history = useHistory();
  const { data, isLoading } = useWatches();

  const watches = useMemo(
    () =>
      [...(data?.watches ?? [])]
        .filter((watch) => watch.id !== SYSTEM_SECURITY_WATCH_OFFICER_ID)
        .sort(compareWatchesForDisplay),
    [data?.watches]
  );

  return (
    <aside
      aria-label={i18n.SUBNAV_ARIA_LABEL}
      data-test-subj="alertZeroWatchesSubnav"
      css={css`
        display: flex;
        flex-direction: column;
        width: ${ALERTZERO_WATCHES_SUBNAV_WIDTH}px;
        flex-shrink: 0;
        height: 100%;
        background: ${euiTheme.colors.backgroundBaseSubdued};
      `}
    >
      <div
        css={css`
          display: flex;
          align-items: center;
          /* 48px row + border below it — compact AppHeader puts min-height on the row, not the box. */
          min-height: calc(${NAV_HEADER_HEIGHT_PX}px + ${euiTheme.border.width.thin});
          padding: 0 ${euiTheme.size.m};
          border-bottom: ${euiTheme.border.thin};
          flex-shrink: 0;
        `}
      >
        <EuiTitle size="xs">
          <h2>{BRAND_TITLE}</h2>
        </EuiTitle>
      </div>

      <div
        css={css`
          flex: 1;
          min-height: 0;
          overflow: auto;
          padding: ${euiTheme.size.s};
        `}
      >
        <EuiListGroup maxWidth={false}>
          <EuiListGroupItem
            label={i18n.SUBNAV_INVESTIGATIONS}
            isActive={active === INVESTIGATIONS_SECTION_ID}
            onClick={() => history.push('/')}
            data-test-subj="alertZeroWatchesSubnav-investigations"
            aria-current={active === INVESTIGATIONS_SECTION_ID ? 'page' : undefined}
          />
        </EuiListGroup>
        <NavSectionTitle>{i18n.PAGE_TITLE}</NavSectionTitle>
        {isLoading && watches.length === 0 ? (
          <EuiSkeletonText
            lines={5}
            size="s"
            isLoading
            announceLoadedStatus={false}
            aria-label={i18n.LOADING_WATCHES}
            data-test-subj="alertZeroWatchesSubnavLoading"
          />
        ) : (
          <EuiListGroup
            maxWidth={false}
            css={css`
              display: flex;
              flex-direction: column;
              gap: 2px;
            `}
          >
            {watches.map((watch) => (
              <WatchNavItem key={watch.id} watch={watch} isActive={watch.id === active} />
            ))}
          </EuiListGroup>
        )}
        {children ?? <WatchesPageSavedViews />}
      </div>
    </aside>
  );
};

export const NavSectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiText
      size="xs"
      color="subdued"
      css={css`
        padding: ${euiTheme.size.m} ${euiTheme.size.s} ${euiTheme.size.xs};
        font-weight: ${euiTheme.font.weight.semiBold};
      `}
    >
      {children}
    </EuiText>
  );
};

const WatchNavItem: React.FC<{ watch: Watch; isActive: boolean }> = ({ watch, isActive }) => {
  const { euiTheme } = useEuiTheme();
  const history = useHistory();
  const path = `/watches/${encodeURIComponent(watch.id)}`;

  const label = (
    <span
      css={css`
        display: flex;
        align-items: center;
        gap: ${euiTheme.size.s};
        max-width: 100%;
        min-width: 0;
      `}
    >
      <span
        css={css`
          flex: 1 1 auto;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        `}
      >
        {watch.name}
      </span>
    </span>
  );

  return (
    <EuiListGroupItem
      label={label}
      isActive={isActive}
      onClick={() => history.push(path)}
      data-test-subj={`alertZeroWatchesSubnav-${watch.id}`}
      aria-current={isActive ? 'page' : undefined}
    />
  );
};
