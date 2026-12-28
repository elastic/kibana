/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SourceType } from './types';
import type { SourceFilterOption } from './source_filter';
import { SourceFilter } from './source_filter';

interface SourcesToolbarProps {
  query: string;
  typeOptions: Array<SourceFilterOption<SourceType>>;
  selectedTypes: SourceType[];
  isRefreshing: boolean;
  onQueryChange: (query: string) => void;
  onSelectedTypesChange: (types: SourceType[]) => void;
  onRefresh: () => void;
  /** Omitted for users who cannot edit the unit, which hides the add button. */
  onAddSource?: () => void;
  isAddDisabled?: boolean;
}

export const SourcesToolbar = ({
  query,
  typeOptions,
  selectedTypes,
  isRefreshing,
  onQueryChange,
  onSelectedTypesChange,
  onRefresh,
  onAddSource,
  isAddDisabled = false,
}: SourcesToolbarProps) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem>
        <EuiFieldSearch
          fullWidth
          compressed
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={i18n.translate('xpack.streams.sources.searchPlaceholder', {
            defaultMessage: 'Search sources — e.g. AWS, nginx, OTLP',
          })}
          aria-label={i18n.translate('xpack.streams.sources.searchAriaLabel', {
            defaultMessage: 'Search sources',
          })}
          data-test-subj="streamsSourcesSearch"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFilterGroup compressed>
          <SourceFilter
            label={i18n.translate('xpack.streams.sources.typeFilterLabel', {
              defaultMessage: 'Type',
            })}
            options={typeOptions}
            selectedValues={selectedTypes}
            onChange={onSelectedTypesChange}
          />
        </EuiFilterGroup>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiToolTip
          content={i18n.translate('xpack.streams.sources.refreshButtonLabel', {
            defaultMessage: 'Refresh',
          })}
          disableScreenReaderOutput
        >
          <EuiButtonIcon
            color="primary"
            display="base"
            iconType="refresh"
            size="s"
            isLoading={isRefreshing}
            onClick={onRefresh}
            aria-label={i18n.translate('xpack.streams.sources.refreshButtonAriaLabel', {
              defaultMessage: 'Refresh sources',
            })}
            data-test-subj="streamsSourcesRefreshButton"
          />
        </EuiToolTip>
      </EuiFlexItem>
      {onAddSource && (
        <>
          <EuiFlexItem grow={false} aria-hidden>
            <EuiHorizontalRule
              margin="none"
              css={css`
                block-size: ${euiTheme.size.l};
                inline-size: ${euiTheme.border.width.thin};
              `}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              fill
              onClick={onAddSource}
              isDisabled={isAddDisabled}
              data-test-subj="streamsAddSourceButton"
            >
              {i18n.translate('xpack.streams.sources.addSourceButtonLabel', {
                defaultMessage: 'Add source',
              })}
            </EuiButton>
          </EuiFlexItem>
        </>
      )}
    </EuiFlexGroup>
  );
};
