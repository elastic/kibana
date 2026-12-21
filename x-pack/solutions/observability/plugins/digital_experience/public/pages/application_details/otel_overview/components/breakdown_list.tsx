/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { OverviewFilters } from '../../../../../common/overview_filters';
import type { Breakdowns } from '../../../../../common/types/usage';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../../../ebt_constants';
import type { SessionsListUrlQuery } from '../../../../utils/sessions_list_query';
import type { BarListItem } from '../../../../components/bar_list';
import { BarList } from '../../../../components/bar_list';
import { countryName } from '../../../../utils/country_name';
import { browserIcon, deviceIcon, osIcon } from '../../../../components/client_icons';
import { FILTER_EBT_ELEMENTS } from './overview_filter_labels';

/** The filters the breakdowns can set by a click on a row. */
export type BreakdownFilterName = 'browser' | 'os' | 'device' | 'country';

const sessionsLinkLabel = (name: string) => {
  return i18n.translate('xpack.digitalExperience.overview.breakdowns.sessionsLink', {
    defaultMessage: 'Sessions on {name}',
    values: { name },
  });
};

const filterLabel = (name: string, isSelected: boolean) => {
  return isSelected
    ? i18n.translate('xpack.digitalExperience.overview.breakdowns.removeFilter', {
        defaultMessage: 'Stop filtering by {name}',
        values: { name },
      })
    : i18n.translate('xpack.digitalExperience.overview.breakdowns.filter', {
        defaultMessage: 'Filter by {name}',
        values: { name },
      });
};

export interface BreakdownItemsParams {
  /** The Overview's filters, to tell which rows are selected. */
  filters: OverviewFilters;
  /** Whether the theme is dark, which some icons have a variant for. */
  isDarkMode?: boolean;
  /** The sessions of the application, narrowed by the given filters. */
  sessionsHref: (query: SessionsListUrlQuery) => string;
  /** Includes the value in the filter, or removes it when it is included already. */
  onSelectFilter: (filter: BreakdownFilterName, value: string) => void;
}

/** The icon of a value of a breakdown, `null` for a value or a breakdown without one. */
const iconOf = (filter: BreakdownFilterName, name: string, dark: boolean) => {
  switch (filter) {
    case 'browser':
      return browserIcon(name);
    case 'os':
      return osIcon(name, dark);
    case 'device':
      return deviceIcon(name);
    default:
      return null;
  }
};

/**
 * The rows of a breakdown: a click on a name filters the Overview by it, or takes the filter off
 * when it is already selected, and the arrow opens its sessions (`sessionsLinkElement` names it in
 * the usage events; a device has none, as Sessions has no device filter).
 */
export const breakdownItems = (
  { filters, sessionsHref, onSelectFilter, isDarkMode = false }: BreakdownItemsParams,
  items: Breakdowns['browsers'],
  filter: BreakdownFilterName,
  sessionsLinkElement?: string
): BarListItem[] => {
  return items.map(({ name, pageLoads }) => {
    const isSelected = (filters[filter] ?? []).some(
      ({ value, exclude }) => value === name && !exclude
    );
    const icon = iconOf(filter, name, isDarkMode);
    return {
      key: name,
      value: pageLoads,
      label: (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          {icon && (
            <EuiFlexItem
              grow={false}
              css={{ display: 'flex' }}
              data-test-subj={`digitalExperienceOverviewBreakdownIcon-${filter}`}
            >
              {icon}
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false} className="eui-textTruncate">
            <EuiLink
              color={isSelected ? 'primary' : 'text'}
              css={{ fontWeight: isSelected ? 600 : undefined }}
              aria-pressed={isSelected}
              aria-label={filterLabel(name, isSelected)}
              onClick={() => onSelectFilter(filter, name)}
              data-test-subj={`digitalExperienceOverviewBreakdownFilter-${filter}-${name}`}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: FILTER_EBT_ELEMENTS[filter],
              })}
            >
              {filter === 'country' ? countryName(name) : name}
            </EuiLink>
          </EuiFlexItem>
          {sessionsLinkElement && filter !== 'device' && (
            <EuiFlexItem grow={false}>
              <EuiButtonIcon
                iconType="chevronSingleRight"
                size="xs"
                data-test-subj="digitalExperienceOverviewBreakdownSessionsLink"
                href={sessionsHref({ [filter]: name })}
                aria-label={sessionsLinkLabel(name)}
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                  element: sessionsLinkElement,
                })}
              />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      ),
    };
  });
};

/** Two columns where the list is wide enough, the rows of the first half down the first. */
const twoColumnsCss = (gap: string) =>
  css({
    display: 'grid',
    gap,
    gridTemplateColumns: 'minmax(0, 1fr)',
    '@container (min-width: 520px)': {
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    },
  });

/**
 * A titled list of rows with a bar for each one's share of `total`. `inTwoColumns` spreads a long
 * list over two columns when its width allows, as in a panel of its own.
 */
export function Breakdown({
  label,
  items,
  total,
  inTwoColumns = false,
  'data-test-subj': dataTestSubj,
}: {
  label: string;
  items: BarListItem[];
  /** The denominator of each row's share. */
  total: number;
  inTwoColumns?: boolean;
  'data-test-subj': string;
}) {
  const { euiTheme } = useEuiTheme();
  const middle = Math.ceil(items.length / 2);
  const lists = inTwoColumns ? [items.slice(0, middle), items.slice(middle)] : [items];
  return (
    <section data-test-subj={dataTestSubj}>
      <EuiTitle size="xxs">
        <h3>{label}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {inTwoColumns ? (
        // The columns follow the width of the list, not of the window.
        <div css={{ containerType: 'inline-size' }}>
          <div css={twoColumnsCss(euiTheme.size.xl)}>
            {lists
              .filter((list) => list.length > 0)
              .map((list) => (
                <BarList key={list[0].key} items={list} total={total} aria-label={label} />
              ))}
          </div>
        </div>
      ) : (
        <BarList items={items} total={total} aria-label={label} />
      )}
    </section>
  );
}
