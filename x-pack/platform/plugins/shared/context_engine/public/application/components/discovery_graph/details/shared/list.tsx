/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiSelectable,
  EuiSpacer,
  EuiText,
  EuiTextBlockTruncate,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiSelectableOption, EuiSelectableSearchableProps } from '@elastic/eui';
import type { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../ki/shared/ki_type_display';
import { LegendShape } from '../../graph/canvas/shapes/legend_shape';
import type { NodeShape } from '../../graph/levels';

const MIN_ITEMS_FOR_SEARCH = 10;
const DETAILS_ROW_TITLE_MAX_LINES = 2;

interface DetailsListOptionData {
  key: string;
  // Optional because it travels in `data`, which EUI spreads into `renderOption` only.
  row?: React.ReactNode;
}
type DetailsListOption = EuiSelectableOption<DetailsListOptionData>;

export interface DetailsListItem {
  id: string;
  title: string;
  shape: NodeShape;
  color: string;
  isTitleCapitalized?: boolean;
  meta: React.ReactNode;
  'data-test-subj': string;
}

interface DetailsListRowContentProps {
  title: string;
  shape: NodeShape;
  color: string;
  isTitleCapitalized?: boolean;
  meta: React.ReactNode;
}

const DetailsListRowContent = ({
  title,
  shape,
  color,
  isTitleCapitalized = false,
  meta,
}: DetailsListRowContentProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
      <EuiFlexItem grow={false}>
        <LegendShape shape={shape} color={color} />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiTextBlockTruncate lines={DETAILS_ROW_TITLE_MAX_LINES} cloneElement title={title}>
          <EuiText
            size="s"
            color={euiTheme.colors.textHeading}
            css={isTitleCapitalized ? kiLabelCapitalizeCss : undefined}
          >
            {title}
          </EuiText>
        </EuiTextBlockTruncate>
        <EuiText size="xs" color="subdued">
          {meta}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

interface DetailsListProps {
  items: readonly DetailsListItem[];
  'aria-label': string;
  onSelect: (id: string) => void;
  note?: React.ReactElement | null;
  search?: {
    label: string;
    noMatchesMessage: string;
    ebtProps?: ReturnType<typeof getEbtProps>;
  };
}

export const DetailsList = ({
  items,
  'aria-label': ariaLabel,
  onSelect,
  note,
  search,
}: DetailsListProps): React.ReactElement | null => {
  if (items.length === 0) {
    return null;
  }

  const showSearch = search !== undefined && items.length > MIN_ITEMS_FOR_SEARCH;

  const searchableProps: EuiSelectableSearchableProps<DetailsListOptionData> = showSearch
    ? {
        searchable: true,
        searchProps: {
          'data-test-subj': 'contextDiscoveryGraphDetailsSearchBox',
          placeholder: i18n.translate(
            'xpack.contextEngine.discoveryGraph.details.searchPlaceholder',
            {
              defaultMessage: 'Search',
            }
          ),
          'aria-label': search.label,
          ...search.ebtProps,
        },
      }
    : { searchable: false };

  const options: DetailsListOption[] = items.map((item) => ({
    key: item.id,
    label: item.title,
    'data-test-subj': item['data-test-subj'],
    data: {
      row: (
        <DetailsListRowContent
          title={item.title}
          shape={item.shape}
          color={item.color}
          isTitleCapitalized={item.isTitleCapitalized}
          meta={item.meta}
        />
      ),
    },
  }));

  return (
    <EuiSelectable<DetailsListOptionData>
      aria-label={ariaLabel}
      options={options}
      singleSelection
      onChange={(_nextOptions, _event, changedOption) => {
        onSelect(changedOption.key);
      }}
      renderOption={({ row }) => row}
      listProps={{
        isVirtualized: false,
        showIcons: false,
        bordered: false,
        onFocusBadge: false,
      }}
      noMatchesMessage={search?.noMatchesMessage}
      {...searchableProps}
    >
      {(list, searchBox) => (
        <>
          {searchBox}
          {searchBox !== undefined ? <EuiSpacer size="s" /> : null}
          {note}
          {note ? <EuiSpacer size="s" /> : null}
          {list}
        </>
      )}
    </EuiSelectable>
  );
};
