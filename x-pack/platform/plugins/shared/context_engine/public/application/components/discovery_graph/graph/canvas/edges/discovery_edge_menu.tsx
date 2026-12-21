/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiHighlight,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiText,
  EuiTextTruncate,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiSelectableOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { capitalize } from 'lodash';
import React, { useMemo } from 'react';
import { MAX_KI_CONNECTIONS } from '../../../../../../../common/constants';
import { formatKiTypeLabel } from '../../../../../utils/ki_display';
import type { DiscoveryEdgeDestination, DiscoveryEdgeLink } from '../../../types';
import { sortEdgeLinks } from '../../edges/sort_edge_links';
import { GROUP_COLORS } from '../../levels';
import { LegendShape } from '../shapes/legend_shape';

// The half row cut off at the bottom hints that the list scrolls.
const MAX_VISIBLE_ROWS = 3.5;
const SEARCHABLE_MIN_LINKS = 9;
const MENU_WIDTH_IN_BASE_UNITS = 24;
// Rows hold two lines: the title, then the relation and type.
const ROW_HEIGHT_IN_BASE_UNITS = 3;

const menuAriaLabel = i18n.translate('xpack.contextEngine.discoveryGraph.edgeMenu.ariaLabel', {
  defaultMessage: 'Connected Knowledge documents',
});

export interface DiscoveryEdgeMenuProps {
  links: readonly DiscoveryEdgeLink[];
  /** Viewport coordinates the popover is pinned at. */
  anchor: { x: number; y: number };
  /** Whether the API capped the connections, so more exist than the list shows. */
  isTruncated: boolean;
  onSelect: (destination: DiscoveryEdgeDestination) => void;
  onClose: () => void;
}

export const DiscoveryEdgeMenu = ({
  links,
  anchor,
  isTruncated,
  onSelect,
  onClose,
}: DiscoveryEdgeMenuProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const sortedLinks = useMemo(() => sortEdgeLinks(links), [links]);

  const options = useMemo(
    (): EuiSelectableOption[] =>
      sortedLinks.map(({ label, groupId, destination: { kiNodeId } }) => ({
        key: kiNodeId,
        label,
        prepend: <LegendShape shape="dot" color={GROUP_COLORS[groupId](euiTheme)} />,
        'data-test-subj': `contextDiscoveryGraphEdgeMenuRow-${kiNodeId}`,
      })),
    [sortedLinks, euiTheme]
  );

  const findLink = (key: string | undefined): DiscoveryEdgeLink | undefined =>
    sortedLinks.find(({ destination }) => destination.kiNodeId === key);

  const renderOption = ({ key, label }: EuiSelectableOption, searchValue: string) => {
    const link = findLink(key);
    return (
      <>
        <EuiTextTruncate text={label}>
          {(truncatedLabel) => <EuiHighlight search={searchValue}>{truncatedLabel}</EuiHighlight>}
        </EuiTextTruncate>
        {link ? (
          <EuiText size="xs" color="subdued" className="eui-textTruncate">
            {`${capitalize(formatKiTypeLabel(link.relation))} · ${capitalize(link.typeLabel)}`}
          </EuiText>
        ) : null}
      </>
    );
  };

  return (
    <EuiPopover
      isOpen
      ownFocus
      aria-label={menuAriaLabel}
      closePopover={onClose}
      panelPaddingSize="none"
      panelStyle={{ inlineSize: MENU_WIDTH_IN_BASE_UNITS * euiTheme.base }}
      style={{ position: 'fixed', left: anchor.x, top: anchor.y }}
      panelProps={{ 'data-test-subj': 'contextDiscoveryGraphEdgeMenu' }}
      button={<span />}
    >
      <EuiSelectable
        singleSelection
        searchable={links.length >= SEARCHABLE_MIN_LINKS}
        aria-label={menuAriaLabel}
        options={options}
        renderOption={renderOption}
        height={Math.min(links.length, MAX_VISIBLE_ROWS) * ROW_HEIGHT_IN_BASE_UNITS * euiTheme.base}
        listProps={{
          isVirtualized: false,
          // Frees the space the check icon would take before the dot.
          showIcons: false,
          // We truncate in renderOption; this stops EUI adding a native `title` tooltip.
          truncationProps: { truncation: 'end' },
        }}
        onChange={(_options, _event, clicked) => {
          const link = findLink(clicked.key);
          if (link) {
            onSelect(link.destination);
          }
        }}
      >
        {(list, search) => (
          <>
            {search}
            {list}
          </>
        )}
      </EuiSelectable>
      {isTruncated ? (
        <EuiPopoverFooter data-test-subj="contextDiscoveryGraphEdgeMenuTruncatedFooter">
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.contextEngine.discoveryGraph.edgeMenu.truncatedFooter', {
              defaultMessage:
                'Showing the {max, number} most recently updated connections. There are more.',
              values: { max: MAX_KI_CONNECTIONS },
            })}
          </EuiText>
        </EuiPopoverFooter>
      ) : null}
    </EuiPopover>
  );
};
