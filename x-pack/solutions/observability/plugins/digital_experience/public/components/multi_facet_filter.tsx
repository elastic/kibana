/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiFieldSearch,
  EuiFilterButton,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FILTER_VALUE_CAP } from '../../common/filter_values';
import type { FilterValue } from '../../common/filter_values';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import { FacetOptions } from './facet_options';
import type { FacetOptionsProps } from './facet_options';
import { filterPillText, filterSelectionTexts } from './filter_pills';
import { FilterLimitNote } from './filter_limit_note';

const listCss = css({ inlineSize: 320 });

const FILTER_OPTIONS_PLACEHOLDER = i18n.translate(
  'xpack.digitalExperience.multiFacetFilter.search',
  {
    defaultMessage: 'Filter options',
  }
);

const selectionText = (label: string, values: FilterValue[]): string => {
  const [included, excluded] = filterSelectionTexts(label, values);
  if (!excluded) return included ?? label;
  return i18n.translate('xpack.digitalExperience.multiFacetFilter.mixedSelectionLabel', {
    defaultMessage: '{included}; {excluded}',
    values: { included, excluded },
  });
};

interface MultiFacetFilterProps extends Omit<FacetOptionsProps, 'search' | 'isFreeText'> {
  label: string;
  isLoading: boolean;
  note?: string;
}

export function MultiFacetFilter({
  name,
  label,
  buckets,
  values,
  onChange,
  formatters,
  isLoading,
  ebtElement,
  note,
  'data-test-subj': dataTestSubj,
}: MultiFacetFilterProps) {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const popoverId = useGeneratedHtmlId({ prefix: dataTestSubj });
  const fullText = selectionText(label, values);
  const first = values[0];
  const closePopover = () => {
    setIsOpen(false);
    setSearch('');
  };

  return (
    <EuiPopover
      id={popoverId}
      aria-label={label}
      isOpen={isOpen}
      closePopover={closePopover}
      panelPaddingSize="none"
      button={
        <EuiFilterButton
          data-test-subj={dataTestSubj}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_FILTER,
            element: ebtElement,
          })}
          css={css({ maxInlineSize: '18em' })}
          aria-label={fullText}
          title={fullText}
          textProps={{ title: fullText }}
          iconType="chevronSingleDown"
          onClick={() => (isOpen ? closePopover() : setIsOpen(true))}
          isSelected={isOpen}
          hasActiveFilters={values.length > 0}
        >
          {values.length > 1 ? (
            <span css={css({ display: 'flex', gap: euiTheme.size.xs })}>
              <span className="eui-textTruncate">
                {filterPillText({ label, values: [first.value], exclude: first.exclude })}
              </span>{' '}
              {i18n.translate('xpack.digitalExperience.multiFacetFilter.moreValuesLabel', {
                defaultMessage: '+{count}',
                values: { count: values.length - 1 },
              })}
            </span>
          ) : (
            fullText
          )}
        </EuiFilterButton>
      }
    >
      <div css={listCss} data-test-subj={`${dataTestSubj}List`}>
        <EuiPopoverTitle paddingSize="s">
          <EuiFieldSearch
            compressed
            fullWidth
            isLoading={isLoading}
            placeholder={FILTER_OPTIONS_PLACEHOLDER}
            aria-label={label}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            data-test-subj={`${dataTestSubj}Search`}
          />
        </EuiPopoverTitle>
        <FacetOptions
          name={name}
          buckets={buckets}
          values={values}
          onChange={onChange}
          formatters={formatters}
          ebtElement={ebtElement}
          data-test-subj={dataTestSubj}
          search={search}
          isLoading={isLoading}
        />
        <FacetFilterFooter
          note={note}
          selectedCount={values.length}
          onClear={() => onChange([])}
          ebtElement={ebtElement}
          dataTestSubj={dataTestSubj}
        />
      </div>
    </EuiPopover>
  );
}

function FacetFilterFooter({
  note,
  selectedCount,
  onClear,
  ebtElement,
  dataTestSubj,
}: {
  note?: string;
  selectedCount: number;
  onClear: () => void;
  ebtElement: string;
  dataTestSubj: string;
}) {
  if (note === undefined && !selectedCount) return null;
  return (
    <EuiPopoverFooter paddingSize="s">
      {note !== undefined && (
        <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}Note`}>
          {note}
        </EuiText>
      )}
      {selectedCount >= FILTER_VALUE_CAP && (
        <FilterLimitNote data-test-subj={`${dataTestSubj}LimitNote`} />
      )}
      {selectedCount > 0 && (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          iconType="cross"
          onClick={onClear}
          data-test-subj={`${dataTestSubj}Clear`}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
            element: ebtElement,
          })}
        >
          {i18n.translate('xpack.digitalExperience.multiFacetFilter.clear', {
            defaultMessage: 'Clear selection',
          })}
        </EuiButtonEmpty>
      )}
    </EuiPopoverFooter>
  );
}
