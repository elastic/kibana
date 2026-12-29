/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import {
  EuiHorizontalRule,
  EuiSkeletonText,
  EuiTitle,
  useEuiTheme,
  useEuiShadow,
} from '@elastic/eui';
import { useHistory } from 'react-router-dom';
import { compareWatchesForDisplay, SYSTEM_SECURITY_WATCH_OFFICER_ID } from '@kbn/alertzero-common';
import { ALERTZERO_WATCHES_SUBNAV_WIDTH } from '../../../components/layout/constants';
import {
  getNavItemCss,
  navItemLabelCss,
  NavSectionTitle,
} from '../../../components/layout/alertzero_nav_item';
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

export const INVESTIGATIONS_SECTION_ID = 'investigations';

/** The nav card's header row, above the items. */
const NAV_HEADER_HEIGHT_PX = 44;
/** The title's inset from the card's edge. */
const NAV_HEADER_INSET_PX = 20;
/** Space above and below the divider before Saved views. */
const DIVIDER_MARGIN_TOP_PX = 11;
const DIVIDER_MARGIN_BOTTOM_PX = 12;

const NavItem: React.FC<{
  label: string;
  isActive: boolean;
  onClick: () => void;
  'data-test-subj': string;
}> = ({ label, isActive, onClick, 'data-test-subj': dataTestSubj }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <li>
      <button
        type="button"
        css={getNavItemCss(euiTheme, isActive)}
        onClick={onClick}
        aria-current={isActive ? 'page' : undefined}
        data-test-subj={dataTestSubj}
      >
        <span css={navItemLabelCss}>{label}</span>
      </button>
    </li>
  );
};

const navListCss = css`
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
`;

interface AlertZeroWatchesNavProps {
  active: WatchesSectionId;
  /** Replaces the saved views section, which opens a view on the Investigations queue. */
  children?: React.ReactNode;
}

/** The AlertZero side nav: a card beside the page, with Investigations, Watches and saved views. */
export const AlertZeroWatchesNav: React.FC<AlertZeroWatchesNavProps> = ({ active, children }) => {
  const { euiTheme } = useEuiTheme();
  const shadow = useEuiShadow('xs');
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
        border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued};
        border-radius: ${euiTheme.size.base};
        background: ${euiTheme.colors.backgroundBasePlain};
        ${shadow};
      `}
    >
      <div
        css={css`
          display: flex;
          align-items: center;
          min-height: ${NAV_HEADER_HEIGHT_PX}px;
          padding: ${euiTheme.size.m} ${NAV_HEADER_INSET_PX}px 0;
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
          padding: ${euiTheme.size.m};
        `}
      >
        <ul css={navListCss}>
          <NavItem
            label={i18n.SUBNAV_INVESTIGATIONS}
            isActive={active === INVESTIGATIONS_SECTION_ID}
            onClick={() => history.push('/')}
            data-test-subj="alertZeroWatchesSubnav-investigations"
          />
        </ul>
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
          <ul css={navListCss}>
            {watches.map((watch) => (
              <NavItem
                key={watch.id}
                label={watch.name}
                isActive={watch.id === active}
                onClick={() => history.push(`/watches/${encodeURIComponent(watch.id)}`)}
                data-test-subj={`alertZeroWatchesSubnav-${watch.id}`}
              />
            ))}
          </ul>
        )}
        <EuiHorizontalRule
          margin="none"
          css={css`
            margin-block: ${DIVIDER_MARGIN_TOP_PX}px ${DIVIDER_MARGIN_BOTTOM_PX}px;
          `}
        />
        {children ?? <WatchesPageSavedViews />}
      </div>
    </aside>
  );
};
