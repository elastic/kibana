/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EuiCollapsibleNavProps, UseEuiTheme } from '@elastic/eui';
import {
  EuiThemeProvider,
  EuiCollapsibleNav,
  EuiCollapsibleNavGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiListGroup,
  EuiListGroupItem,
  EuiButton,
  useEuiTheme,
  euiYScroll,
  mathWithUnits,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { groupBy, sortBy } from 'lodash';
import React, { useMemo } from 'react';
import type { AppCategory } from '@kbn/core-application-common';
import type { ChromeNavLink } from '@kbn/core-chrome-browser';
import {
  useRecentlyAccessed,
  useCustomNavLink,
  useNavLinks,
  useCurrentAppId,
  useNavigateToUrl,
  useBasePath,
  useHomeHref,
} from '../shared/chrome_hooks';
import {
  createEuiListItem,
  createRecentNavLink,
  isModifiedOrPrevented,
  createEuiButtonItem,
  createOverviewLink,
} from '../shared/nav_link';
const getCollapsibleNavStyles = (euiThemeContext: UseEuiTheme) => {
  const { euiTheme } = euiThemeContext;
  const solutionsMinHeight = mathWithUnits(euiTheme.size.base, (x) => x * 10);
  const _euiYScroll = euiYScroll(euiThemeContext);

  return {
    // Always allow the nav to scroll when its content is taller than the viewport (e.g. 400% zoom)
    navCss: css({
      overflowY: 'auto',
    }),
    navListGroupCss: css({
      gap: euiTheme.size.xs,
    }),
    navRecentsListGroupCss: [
      css({ maxHeight: `calc(${euiTheme.size.base} * 10)`, marginRight: `-${euiTheme.size.s}` }),
      _euiYScroll,
    ],
    // Fills the remaining height and scrolls on its own, but never collapses below a usable size
    navSolutions: [_euiYScroll, css({ minBlockSize: solutionsMinHeight })],
    navSolutionGroupButton: css({ display: 'block', '&:hover': { textDecoration: 'none' } }),
    navSolutionGroupLink: css({ display: 'block', '&:hover': { textDecoration: 'underline' } }),
  };
};

function getAllCategories(
  allCategorizedLinks: Record<string, ChromeNavLink[]>
): Record<string, AppCategory | undefined> {
  const allCategories = {} as Record<string, AppCategory | undefined>;

  for (const [key, value] of Object.entries(allCategorizedLinks)) {
    allCategories[key] = value[0].category;
  }

  return allCategories;
}

function getOrderedCategories(
  mainCategories: Record<string, ChromeNavLink[]>,
  categoryDictionary: ReturnType<typeof getAllCategories>
) {
  return sortBy(
    Object.keys(mainCategories),
    (categoryName) => categoryDictionary[categoryName]?.order
  );
}

function getCategoryLocalStorageKey(id: string) {
  return `core.navGroup.${id}`;
}

function getIsCategoryOpen(id: string, storage: Storage) {
  const value = storage.getItem(getCategoryLocalStorageKey(id)) ?? 'true';

  return value === 'true';
}

function setIsCategoryOpen(id: string, isOpen: boolean, storage: Storage) {
  storage.setItem(getCategoryLocalStorageKey(id), `${isOpen}`);
}

interface Props {
  id: string;
  isNavOpen: boolean;
  storage?: Storage;
  closeNav: () => void;
  button: EuiCollapsibleNavProps['button'];
}

const overviewIDsToHide = ['kibanaOverview'];
const overviewIDs = [
  'kibanaOverview',
  'observability-overview',
  'securitySolutionUI:launchpad',
  'management',
  'enterpriseSearch',
];

export function CollapsibleNav({
  id,
  isNavOpen,
  storage = window.localStorage,
  closeNav,
  button,
}: Props) {
  const basePath = useBasePath();
  const navigateToUrl = useNavigateToUrl();
  const homeHref = useHomeHref();
  const allLinks = useNavLinks();

  const allowedLinks = useMemo(
    () =>
      allLinks.filter(
        (link) =>
          // Filtering out hidden links,
          link.visibleIn.includes('classicSideNav') &&
          // and non-data overview pages
          !overviewIDsToHide.includes(link.id)
      ),
    [allLinks]
  );

  // Find just the integrations link
  const integrationsLink = useMemo(
    () => allLinks.find((link) => link.id === 'integrations'),
    [allLinks]
  );
  // Find all the overview (landing page) links
  const overviewLinks = useMemo(
    () => allLinks.filter((link) => overviewIDs.includes(link.id)),
    [allLinks]
  );

  const recentlyAccessed = useRecentlyAccessed();
  const customNavLink = useCustomNavLink();
  const appId = useCurrentAppId();

  const groupedNavLinks = groupBy(allowedLinks, (link) => link?.category?.id);
  const { undefined: unknowns = [], ...allCategorizedLinks } = groupedNavLinks;
  const categoryDictionary: Record<string, AppCategory | undefined> =
    getAllCategories(allCategorizedLinks);
  const orderedCategories: string[] = getOrderedCategories(allCategorizedLinks, categoryDictionary);

  const readyForEUI = (link: ChromeNavLink, needsIcon: boolean = false) => {
    return createEuiListItem({
      link,
      appId,
      dataTestSubj: 'collapsibleNavAppLink',
      navigateToUrl,
      onClick: closeNav,
      ...(needsIcon && { basePath }),
    });
  };
  const styles = getCollapsibleNavStyles(useEuiTheme());

  return (
    <EuiCollapsibleNav
      data-test-subj="collapsibleNav"
      id={id}
      aria-label={i18n.translate('core.ui.primaryNav.screenReaderLabel', {
        defaultMessage: 'Primary',
      })}
      isOpen={isNavOpen}
      onClose={closeNav}
      button={button}
      ownFocus={false}
      size={248}
      css={styles.navCss}
    >
      {customNavLink && (
        <>
          <EuiFlexItem grow={false} style={{ flexShrink: 0 }}>
            <EuiCollapsibleNavGroup
              background="dark"
              className="eui-yScroll"
              style={{ maxHeight: '40vh' }}
            >
              <EuiThemeProvider colorMode="dark">
                <EuiListGroup
                  listItems={[
                    createEuiListItem({
                      link: customNavLink as ChromeNavLink,
                      basePath,
                      navigateToUrl,
                      dataTestSubj: 'collapsibleNavCustomNavLink',
                      onClick: closeNav,
                      externalLink: true,
                    }),
                  ]}
                  maxWidth="none"
                  css={styles.navListGroupCss}
                />
              </EuiThemeProvider>
            </EuiCollapsibleNavGroup>
          </EuiFlexItem>

          <EuiHorizontalRule margin="none" />
        </>
      )}

      {/* Pinned items */}
      <EuiFlexItem grow={false} style={{ flexShrink: 0 }}>
        <EuiCollapsibleNavGroup
          background="light"
          className="eui-yScroll"
          style={{ maxHeight: '40vh' }}
        >
          <EuiListGroup
            aria-label={i18n.translate('core.ui.primaryNav.pinnedLinksAriaLabel', {
              defaultMessage: 'Pinned links',
            })}
            listItems={[
              {
                label: 'Home',
                iconType: 'home',
                href: homeHref,
                'data-test-subj': 'homeLink',
                isActive: appId === 'home',
                onClick: (event) => {
                  if (isModifiedOrPrevented(event)) {
                    return;
                  }

                  event.preventDefault();
                  closeNav();
                  navigateToUrl(homeHref);
                },
              },
            ]}
            maxWidth="none"
            color="text"
            css={styles.navListGroupCss}
          />
        </EuiCollapsibleNavGroup>
      </EuiFlexItem>

      {/* Recently viewed */}
      {recentlyAccessed.length > 0 && (
        <EuiCollapsibleNavGroup
          key="recentlyViewed"
          background="light"
          title={i18n.translate('core.ui.recentlyViewed', { defaultMessage: 'Recently viewed' })}
          isCollapsible={true}
          initialIsOpen={getIsCategoryOpen('recentlyViewed', storage)}
          onToggle={(isCategoryOpen) =>
            setIsCategoryOpen('recentlyViewed', isCategoryOpen, storage)
          }
          data-test-subj="collapsibleNavGroup-recentlyViewed"
        >
          <EuiListGroup
            aria-label={i18n.translate('core.ui.recentlyViewedAriaLabel', {
              defaultMessage: 'Recently viewed links',
            })}
            listItems={recentlyAccessed.map((link) => {
              // TODO #64541
              // Can remove icon from recent links completely
              const { iconType, onClick, ...hydratedLink } = createRecentNavLink(
                link,
                allowedLinks,
                basePath,
                navigateToUrl
              );

              return {
                ...hydratedLink,
                'data-test-subj': 'collapsibleNavAppLink--recent',
                onClick: (event) => {
                  if (!isModifiedOrPrevented(event)) {
                    closeNav();
                    onClick(event);
                  }
                },
              };
            })}
            maxWidth="none"
            color="subdued"
            css={[styles.navListGroupCss, styles.navRecentsListGroupCss]}
          />
        </EuiCollapsibleNavGroup>
      )}

      <EuiHorizontalRule margin="none" />

      <EuiFlexItem css={styles.navSolutions}>
        {/* Kibana, Observability, Security, and Management sections */}
        {orderedCategories.map((categoryName) => {
          const category = categoryDictionary[categoryName]!;
          const overviewLink = overviewLinks.find((link) => link.category === category);

          return (
            <EuiCollapsibleNavGroup
              key={category.id}
              iconType={category.euiIconType}
              iconSize="m"
              buttonElement={overviewLink ? 'div' : 'button'}
              css={styles.navSolutionGroupButton}
              title={
                overviewLink ? (
                  <a
                    className="eui-textInheritColor"
                    css={styles.navSolutionGroupLink}
                    {...createOverviewLink({
                      link: overviewLink,
                      navigateToUrl,
                      onClick: closeNav,
                    })}
                  >
                    {category.label}
                  </a>
                ) : (
                  category.label
                )
              }
              isCollapsible={true}
              initialIsOpen={getIsCategoryOpen(category.id, storage)}
              onToggle={(isCategoryOpen) => setIsCategoryOpen(category.id, isCategoryOpen, storage)}
              data-test-subj={`collapsibleNavGroup-${category.id}`}
            >
              <EuiListGroup
                aria-label={i18n.translate('core.ui.primaryNavSection.screenReaderLabel', {
                  defaultMessage: 'Primary navigation links, {category}',
                  values: { category: category.label },
                })}
                listItems={allCategorizedLinks[categoryName].map((link) => readyForEUI(link))}
                maxWidth="none"
                color="subdued"
                css={styles.navListGroupCss}
              />
            </EuiCollapsibleNavGroup>
          );
        })}

        {/* Things with no category (largely for custom plugins) */}
        {unknowns.map((link, i) => (
          <EuiCollapsibleNavGroup data-test-subj={`collapsibleNavGroup-noCategory`} key={i}>
            <EuiListGroup css={styles.navListGroupCss}>
              <EuiListGroupItem color="text" {...readyForEUI(link, true)} />
            </EuiListGroup>
          </EuiCollapsibleNavGroup>
        ))}
      </EuiFlexItem>
      {integrationsLink && (
        <EuiFlexItem grow={false}>
          {/* Span fakes the nav group into not being the first item and therefore adding a top border */}
          <span />
          <EuiCollapsibleNavGroup>
            <EuiButton
              {...createEuiButtonItem({
                link: integrationsLink,
                navigateToUrl,
                onClick: closeNav,
              })}
              fill
              fullWidth
              iconType="plusCircle"
            >
              {i18n.translate('core.ui.primaryNav.addData', {
                defaultMessage: 'Add integrations',
              })}
            </EuiButton>
          </EuiCollapsibleNavGroup>
        </EuiFlexItem>
      )}
    </EuiCollapsibleNav>
  );
}
