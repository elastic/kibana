/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Super-short-term lab: header + footer for the Infrastructure side panel (the
 * flyout), injected via the chrome side nav's `sidePanelHeader` /
 * `sidePanelFooter` extension slots (see `__kbnSideNavPanelHeader__` /
 * `__kbnSideNavPanelFooter__` in `@kbn/core-chrome-browser-components`).
 *
 * Rendered from streams_app (rather than Observability) so it can reuse the real
 * favorites/search store + the `ManageGroupsModal` without duplicating them. Both
 * slots only emit content for the Infrastructure panel while the super-short-term
 * lab mode is active; every other panel/mode gets `null`.
 *
 * Layout:
 *   - Header (top): a search box filtering both the starred and installed
 *     integration lists.
 *   - Section action: a "Manage groups" cog on the "Starred integrations"
 *     section header, injected via the `getSectionAction`
 *     (`__kbnSideNavSectionAction__`) slot and shown once grouped favorites are
 *     enabled.
 *   - Footer (bottom): the "Group starred integrations" toggle.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import ReactDOM from 'react-dom';
import {
  EuiButtonIcon,
  EuiFieldSearch,
  EuiHorizontalRule,
  EuiListGroup,
  EuiListGroupItem,
  EuiSwitch,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import useObservable from 'react-use/lib/useObservable';
import {
  setNestedNavEnabled,
  useNestedNavEnabled,
  setIntegrationsSearch,
  useIntegrationsSearch,
} from '@kbn/entity-centric-lab-flyout';
import { ManageGroupsModal } from './favorites_group_modals';
import {
  LatestInventoryNavHeader,
  ManageSavedViewsHost,
  SavedViewsSectionAction,
} from '../entities/nav_latest';

const LAB_MODE_SETTING = 'discover:labMode';
const SUPER_SHORT_TERM = 'superShortTerm';
// The Infrastructure panel-opener node id set in the Observability nav tree.
// Shared with the Latest lab, whose panel (renamed "Inventory") reuses the same
// panel-opener node id.
const INFRASTRUCTURE_PANEL_ID = 'entities';
// The "Starred integrations" section id set in the Observability nav tree.
const STARRED_SECTION_ID = 'entityCentricLab-starredIntegrations';
// The Latest lab's "Saved views" section id set in the Observability nav tree.
const SAVED_VIEWS_SECTION_ID = 'entityCentricLab-savedViews';
const SIDE_PANEL_FOOTER_GLOBAL_KEY = '__kbnSideNavPanelFooter__' as const;
const SIDE_PANEL_HEADER_GLOBAL_KEY = '__kbnSideNavPanelHeader__' as const;
const SIDE_PANEL_SECTION_ACTION_GLOBAL_KEY = '__kbnSideNavSectionAction__' as const;

type SidePanelSlotRenderer = (openerNode: { id: string }) => ReactNode;
type SectionActionRenderer = (sectionId: string) => ReactNode;

const useLabModeIsSuperShortTerm = (coreStart: CoreStart): boolean => {
  const labMode = useObservable(
    coreStart.uiSettings.get$<string>(LAB_MODE_SETTING, 'off'),
    coreStart.uiSettings.get<string>(LAB_MODE_SETTING, 'off')
  );
  return labMode === SUPER_SHORT_TERM;
};

const IntegrationsNavHeader = ({ coreStart }: { coreStart: CoreStart }) => {
  const { euiTheme } = useEuiTheme();
  const isSuperShortTerm = useLabModeIsSuperShortTerm(coreStart);
  const query = useIntegrationsSearch();

  if (!isSuperShortTerm) return null;

  // No bottom padding: the search box should sit close to the "Favorites"
  // section below, which already brings its own top padding. Extra bottom
  // padding here would stack on top of it and leave an oversized gap.
  const wrapperStyles = css`
    padding: ${euiTheme.size.s} ${euiTheme.size.m} 0;
  `;

  // The two "existing experience" touchpoints live here (rather than as nav
  // sections) so the search box can sit directly above the "Starred
  // integrations" section, matching the design. Rendered just beneath the panel
  // title via the `sidePanelHeader` slot.
  //
  // They are intentionally illustrative-only (non-interactive): they show where
  // these surfaces fit in the current experience without navigating away. Real
  // navigation would swap the open side panel to the Metrics app's own
  // (identically titled) "Infrastructure" panel and hide the integrations hub.
  //
  // The panel wraps its content in a roving-tabindex keydown handler that
  // hijacks Arrow/Home/End to move between nav links; stop propagation here so
  // those keys behave normally inside the search box.
  return (
    <div css={wrapperStyles} onKeyDown={(event) => event.stopPropagation()}>
      <EuiListGroup gutterSize="none" flush maxWidth={false}>
        <EuiListGroupItem
          size="s"
          label={i18n.translate('xpack.streams.entityCentricLab.integrations.infraInventory', {
            defaultMessage: 'Infrastructure inventory',
          })}
          data-test-subj="entityCentricLabNavInfraInventory"
        />
        <EuiListGroupItem
          size="s"
          label={i18n.translate('xpack.streams.entityCentricLab.integrations.infraHosts', {
            defaultMessage: 'Hosts (24)',
          })}
          data-test-subj="entityCentricLabNavInfraHosts"
        />
      </EuiListGroup>
      {/* The search box is always shown (independent of the "Group starred
          integrations" toggle), sitting between the "existing experience" links
          and the "Favorites" section, matching the design. */}
      <EuiHorizontalRule margin="s" />
      <EuiFieldSearch
        compressed
        fullWidth
        incremental
        value={query}
        placeholder={i18n.translate(
          'xpack.streams.entityCentricLab.integrations.searchPlaceholder',
          { defaultMessage: 'Search' }
        )}
        onChange={(event) => setIntegrationsSearch(event.target.value)}
        aria-label={i18n.translate('xpack.streams.entityCentricLab.integrations.searchAriaLabel', {
          defaultMessage: 'Search integrations',
        })}
        data-test-subj="entityCentricLabIntegrationsNavSearch"
      />
    </div>
  );
};

const IntegrationsNavFooter = ({ coreStart }: { coreStart: CoreStart }) => {
  const { euiTheme } = useEuiTheme();
  const isSuperShortTerm = useLabModeIsSuperShortTerm(coreStart);
  const nestedNavEnabled = useNestedNavEnabled();

  // The panel opener id is shared with infra-short-term mode, so gate on the lab
  // mode too — grouped favorites only exist in super-short-term.
  if (!isSuperShortTerm) return null;

  const wrapperStyles = css`
    padding: ${euiTheme.size.s} ${euiTheme.size.m} ${euiTheme.size.m};
  `;

  // "Manage groups" now lives as a cog on the "Starred integrations" section
  // header (see StarredSectionAction), so the footer only carries the toggle.
  return (
    <div css={wrapperStyles}>
      <EuiHorizontalRule margin="s" />
      <EuiSwitch
        compressed
        checked={nestedNavEnabled}
        label={i18n.translate('xpack.streams.entityCentricLab.integrations.nestedNavToggle', {
          defaultMessage: 'Group favorites',
        })}
        onChange={(event) => setNestedNavEnabled(event.target.checked)}
        data-test-subj="entityCentricLabNestedNavToggle"
      />
    </div>
  );
};

/**
 * The "manage groups" cog, rendered right-aligned on the "Starred integrations"
 * section header via the chrome side nav's `getSectionAction` slot (see
 * `__kbnSideNavSectionAction__`). Only appears while super-short-term is active
 * and grouped favorites are enabled — the same conditions under which the
 * Starred section (and therefore its header) is shown.
 */
const StarredSectionAction = ({ coreStart }: { coreStart: CoreStart }) => {
  const isSuperShortTerm = useLabModeIsSuperShortTerm(coreStart);
  const nestedNavEnabled = useNestedNavEnabled();
  const [isManageOpen, setIsManageOpen] = useState(false);

  if (!isSuperShortTerm || !nestedNavEnabled) return null;

  const manageGroupsLabel = i18n.translate(
    'xpack.streams.entityCentricLab.integrations.manageGroups',
    { defaultMessage: 'Manage favorites' }
  );

  return (
    <>
      <EuiToolTip content={manageGroupsLabel} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="gear"
          color="text"
          size="xs"
          aria-label={manageGroupsLabel}
          onClick={() => setIsManageOpen(true)}
          data-test-subj="entityCentricLabManageGroupsButton"
        />
      </EuiToolTip>
      {isManageOpen ? <ManageGroupsModal onClose={() => setIsManageOpen(false)} /> : null}
    </>
  );
};

/**
 * Register the Infrastructure/Inventory-panel header + footer renderers on
 * `globalThis`. Idempotent — safe to call once on plugin start.
 *
 * The chrome side-nav extension slots are single-valued globals, so this one
 * registration composes the renderers for *both* the super-short-term
 * integrations panel and the Latest inventory panel. Each renderer self-gates on
 * its own lab mode (the modes are mutually exclusive), so only one ever emits
 * content for a given panel.
 */
let manageSavedViewsHostMounted = false;

const mountManageSavedViewsHost = (coreStart: CoreStart): void => {
  if (manageSavedViewsHostMounted || typeof document === 'undefined') return;
  manageSavedViewsHostMounted = true;
  const container = document.createElement('div');
  document.body.appendChild(container);
  ReactDOM.render(
    coreStart.rendering.addContext(<ManageSavedViewsHost coreStart={coreStart} />),
    container
  );
};

export const registerIntegrationsNavFooter = (
  coreStart: CoreStart,
  getTime?: () => { from: string; to: string }
): void => {
  mountManageSavedViewsHost(coreStart);
  const root = globalThis as unknown as Record<string, SidePanelSlotRenderer | undefined>;
  root[SIDE_PANEL_FOOTER_GLOBAL_KEY] = (openerNode) =>
    openerNode?.id === INFRASTRUCTURE_PANEL_ID ? (
      <IntegrationsNavFooter coreStart={coreStart} />
    ) : null;
  root[SIDE_PANEL_HEADER_GLOBAL_KEY] = (openerNode) =>
    openerNode?.id === INFRASTRUCTURE_PANEL_ID ? (
      <>
        <IntegrationsNavHeader coreStart={coreStart} />
        <LatestInventoryNavHeader coreStart={coreStart} />
      </>
    ) : null;

  const sectionActionRoot = globalThis as unknown as Record<
    string,
    SectionActionRenderer | undefined
  >;
  sectionActionRoot[SIDE_PANEL_SECTION_ACTION_GLOBAL_KEY] = (sectionId) => {
    if (sectionId === STARRED_SECTION_ID) return <StarredSectionAction coreStart={coreStart} />;
    if (sectionId === SAVED_VIEWS_SECTION_ID)
      return <SavedViewsSectionAction coreStart={coreStart} getTime={getTime} />;
    return null;
  };
};
