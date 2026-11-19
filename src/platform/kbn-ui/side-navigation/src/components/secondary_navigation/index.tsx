/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, type KeyboardEventHandler, type ReactNode } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { MenuItem, SecondaryMenuItem } from '../../../types';
import { NAVIGATION_SELECTOR_PREFIX } from '../../constants';
import { useNewItems } from '../../hooks/use_new_items';
import { scrollLayoutStyles } from '../../hooks/use_scroll';
import { focusMainContent } from '../../utils/focus_main_content';
import { getFocusableElements } from '../../utils/get_focusable_elements';
import { handleRovingIndex } from '../../utils/handle_roving_index';
import { updateTabIndices } from '../../utils/update_tab_indices';
import { SecondaryMenu } from '../secondary_menu';
import { getSecondaryNavigationStyles, type SecondaryNavigationVariant } from './frame';

export {
  SecondaryNavigationFrame,
  type SecondaryNavigationFrameProps,
  type SecondaryNavigationVariant,
} from './frame';

export interface SecondaryNavigationProps {
  /** The primary menu item whose `sections` are rendered. */
  item: MenuItem;
  activeItemId?: string;
  /** `panel` fills the height of its container; `popover` is height-bounded. */
  variant: SecondaryNavigationVariant;
  headerAction?: ReactNode;
  onItemClick?: (item: SecondaryMenuItem) => void;
}

/**
 * The secondary menu of a primary item, rendered outside the side nav.
 */
export const SecondaryNavigation = ({
  item,
  activeItemId,
  variant,
  headerAction,
  onItemClick,
}: SecondaryNavigationProps): JSX.Element => {
  const euiThemeContext = useEuiTheme();
  const styles = useMemo(
    () => getSecondaryNavigationStyles(euiThemeContext, variant),
    [euiThemeContext, variant]
  );
  const items = useMemo(() => [item], [item]);
  const { getIsNewSecondary } = useNewItems(items, activeItemId);
  const { badgeType, id, label, secondaryMenuTitle, sections } = item;
  const title = secondaryMenuTitle ?? label;
  const testSubj = `${NAVIGATION_SELECTOR_PREFIX}-secondaryNavigation`;

  const ref = useCallback((element: HTMLDivElement | null) => {
    if (element) {
      updateTabIndices(getFocusableElements(element));
    }
  }, []);

  const handleItemClick = (subItem: SecondaryMenuItem) => {
    onItemClick?.(subItem);
    if (!subItem.isExternal) {
      focusMainContent();
    }
  };

  // Escape must reach the popover, and `handleRovingIndex` stops propagation.
  const handleKeyDown: KeyboardEventHandler<HTMLDivElement> = (e) => {
    if (e.key !== 'Escape') {
      handleRovingIndex(e);
    }
  };

  return (
    <nav
      aria-label={i18n.translate('kbnUI.sideNavigation.secondaryNavigationAriaLabel', {
        defaultMessage: '{title} menu',
        values: { title },
      })}
      css={styles}
      data-test-subj={`${testSubj} ${testSubj}_${id}`}
    >
      <div css={scrollLayoutStyles} onKeyDown={handleKeyDown} ref={ref}>
        <SecondaryMenu
          badgeType={badgeType}
          headerAction={headerAction}
          isNew={getIsNewSecondary(id)}
          title={title}
        >
          {sections?.map((section) => (
            <SecondaryMenu.Section
              key={section.id}
              id={section.id}
              isPaginated={section.isPaginated}
              label={section.label}
            >
              {section.items.map((subItem) => (
                <SecondaryMenu.Item
                  key={subItem.id}
                  isCurrent={activeItemId === subItem.id}
                  isHighlighted={activeItemId === subItem.id}
                  isNew={getIsNewSecondary(subItem.id)}
                  onClick={() => handleItemClick(subItem)}
                  testSubjPrefix={`${testSubj}Item`}
                  {...subItem}
                >
                  {subItem.label}
                </SecondaryMenu.Item>
              ))}
            </SecondaryMenu.Section>
          ))}
        </SecondaryMenu>
      </div>
    </nav>
  );
};
