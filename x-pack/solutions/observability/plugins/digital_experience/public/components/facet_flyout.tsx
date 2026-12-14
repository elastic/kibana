/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { isEqual } from 'lodash';
import {
  EuiAccordion,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiNotificationBadge,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FILTER_VALUE_CAP, toggleFilterValue, type FilterValue } from '../../common/filter_values';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import { SEARCH_DEBOUNCE_MS } from '../hooks/use_debounced_text';
import type { FilterFlyout, FlyoutType } from '../hooks/use_filter_flyout';
import { useFilterScroll, type FilterFlyoutTab } from '../hooks/use_filter_scroll';
import type { Formatters } from '../hooks/use_formatters';
import { ApplicationFilterGroup } from './application_tab_toolbar';
import { countSelectedValues, type FacetProps, type FacetValues } from './facet_controls';
import { FilterLimitNote } from './filter_limit_note';
import { FacetOptions } from './facet_options';
import { facetRows, NO_COUNTRY_VALUES } from './multi_facet_filter';
import { TextValueInput } from './text_value_input';

const DEFAULT_FLYOUT_WIDTHS = { overlay: 560, push: 360 } as const;
const MIN_FLYOUT_WIDTH = 280;
const MAX_FLYOUT_WIDTH = 900;
const FLYOUT_WIDTH_STORAGE_KEY = 'xpack.digitalExperience.overview.filtersFlyoutWidth';
const WIDTH_SAVE_DEBOUNCE_MS = 300;

const clampWidth = (width: unknown, fallback: number): number =>
  typeof width === 'number' && Number.isFinite(width)
    ? Math.min(MAX_FLYOUT_WIDTH, Math.max(MIN_FLYOUT_WIDTH, width))
    : fallback;

const useFlyoutWidth = (type: FlyoutType): [number, (width: number) => void] => {
  const [saved, setSaved] = useLocalStorage<Partial<Record<FlyoutType, number>>>(
    FLYOUT_WIDTH_STORAGE_KEY,
    {}
  );
  const savedWidth = clampWidth(saved?.[type], DEFAULT_FLYOUT_WIDTHS[type]);
  const [drag, setDrag] = useState<{ type: FlyoutType; width: number }>();
  useDebounce(
    () => {
      if (drag && drag.width !== clampWidth(saved?.[drag.type], -1)) {
        setSaved({ ...saved, [drag.type]: drag.width });
      }
    },
    WIDTH_SAVE_DEBOUNCE_MS,
    [drag]
  );
  return [drag?.type === type ? drag.width : savedWidth, (width) => setDrag({ type, width })];
};

const SEARCH = i18n.translate('xpack.digitalExperience.filters.findPlaceholder', {
  defaultMessage: 'Find a filter or value',
});

interface ExtraFilters {
  draftKey: string;
  count: number;
  isDirty: boolean;
  reset: () => void;
  render: (search: string) => React.ReactNode;
}

/** Commit each batch of selections as one URL update. */
export function FacetFlyout<Name extends string>({
  tab,
  config,
  options,
  filters,
  draft,
  setDraft,
  formatters,
  onApply,
  flyout: { type: flyoutType, changeType, close, autoApply, setAutoApply },
  environments,
  views,
  extra,
  textFields,
  isLoading,
  preview,
  validationError,
}: FacetProps<Name> & {
  tab: FilterFlyoutTab;
  draft: FacetValues<Name>;
  setDraft: (next: FacetValues<Name>) => void;
  formatters: Pick<Formatters, 'formatNumber'>;
  onApply: (filters: FacetValues<Name>) => void;
  flyout: FilterFlyout;
  environments?: string[];
  views: React.ReactNode;
  extra?: ExtraFilters;
  textFields?: Partial<Record<Name, { placeholder: string; maxLength: number }>>;
  preview?: React.ReactNode;
  validationError?: string;
}) {
  const { labels, elements, actions, notes } = config;
  const names = [...new Set([...config.pinned, ...config.names])];
  const prefix = `${config.prefix}Filters`;
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const { scrollContainerRef, contentRef } = useFilterScroll(tab, Boolean(needle));
  const [savedCollapsed, setCollapsed] = useLocalStorage<Name[]>(
    `xpack.digitalExperience.filters.${tab}.collapsed`
  );
  const [initialCollapsed] = useState(() =>
    names.slice(2).filter((name) => !filters[name]?.length)
  );
  const collapsed = Array.isArray(savedCollapsed) ? savedCollapsed : initialCollapsed;
  const id = useGeneratedHtmlId({ prefix });
  const { euiTheme } = useEuiTheme();
  const [width, setWidth] = useFlyoutWidth(flyoutType);
  const isDirty =
    extra?.isDirty || names.some((name) => !isEqual(draft[name] ?? [], filters[name] ?? []));
  const canApply = isDirty && !validationError;
  const pending = autoApply && canApply;
  const [isSettled] = useDebounce(
    () => {
      if (pending) onApply(draft);
    },
    SEARCH_DEBOUNCE_MS,
    [pending, draft, extra?.draftKey]
  );
  const onClose = () => {
    // Closing during the debounce must not discard an auto-applied selection.
    if (pending && !isSettled()) onApply(draft);
    close();
  };
  const selectedCount = countSelectedValues(draft) + (extra?.count ?? 0);
  const extraFields = extra?.render(needle);
  const visible = names.filter(
    (name) =>
      labels[name].toLowerCase().includes(needle) ||
      facetRows(options?.[name] ?? [], draft[name] ?? []).some(({ value }) =>
        value.toLowerCase().includes(needle)
      )
  );
  const cancelEvent = {
    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CANCEL_FILTERS,
    element: actions.ALL_FILTERS_CANCEL,
  };

  return (
    <EuiFlyout
      onClose={onClose}
      paddingSize="m"
      resizable
      hideCloseButton
      size={width}
      minWidth={MIN_FLYOUT_WIDTH}
      maxWidth={MAX_FLYOUT_WIDTH}
      onResize={setWidth}
      type={flyoutType}
      ownFocus={flyoutType === 'overlay'}
      pushMinBreakpoint="m"
      aria-labelledby={`${id}-title`}
      data-test-subj={`${prefix}Flyout`}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem>
            <EuiTitle size="s">
              <h2 id={`${id}-title`}>
                {i18n.translate('xpack.digitalExperience.overview.filtersFlyout.title', {
                  defaultMessage: 'All filters',
                })}
              </h2>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonGroup
              isIconOnly
              buttonSize="compressed"
              legend={i18n.translate('xpack.digitalExperience.overview.filtersFlyout.typeLegend', {
                defaultMessage: 'Flyout mode',
              })}
              options={[
                {
                  id: 'overlay',
                  label: i18n.translate(
                    'xpack.digitalExperience.overview.filtersFlyout.overlayLabel',
                    { defaultMessage: 'Overlay' }
                  ),
                  iconType: 'layers',
                  'data-test-subj': `${prefix}FlyoutOverlay`,
                },
                {
                  id: 'push',
                  label: i18n.translate(
                    'xpack.digitalExperience.overview.filtersFlyout.pushLabel',
                    { defaultMessage: 'Push' }
                  ),
                  iconType: 'menuRight',
                  'data-test-subj': `${prefix}FlyoutPush`,
                },
              ]}
              idSelected={flyoutType}
              onChange={changeType}
              data-test-subj={`${prefix}FlyoutType`}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonIcon
              iconType="cross"
              color="text"
              aria-label={i18n.translate('xpack.digitalExperience.overview.filtersFlyout.close', {
                defaultMessage: 'Close',
              })}
              onClick={onClose}
              data-test-subj={`${prefix}FlyoutClose`}
              {...getEbtProps(cancelEvent)}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        {flyoutType === 'push' && (
          <>
            <ApplicationFilterGroup
              layout="flyout"
              environments={environments}
              isLoading={isLoading}
            >
              {views}
            </ApplicationFilterGroup>
            <EuiSpacer size="s" />
          </>
        )}
        <EuiFieldSearch
          compressed
          fullWidth
          isClearable
          aria-label={SEARCH}
          placeholder={SEARCH}
          data-test-subj={`${prefix}FlyoutSearch`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </EuiFlyoutHeader>
      <EuiFlyoutBody scrollContainerRef={scrollContainerRef}>
        <div ref={contentRef} css={{ container: 'facetFlyout / inline-size' }}>
          {visible.length === 0 && !extraFields && (
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.digitalExperience.filters.noResultsDescription', {
                defaultMessage: 'No matching filters or values. Try another search.',
              })}
            </EuiText>
          )}
          {extraFields && (
            <>
              {extraFields}
              <EuiSpacer size="m" />
            </>
          )}
          {visible.map((name) => {
            const selected = draft[name] ?? [];
            const buckets = options?.[name] ?? [];
            const isFull = selected.length >= FILTER_VALUE_CAP;
            const textField = textFields?.[name];
            const subj = `${prefix}Flyout-${name}`;
            const change = (values: FilterValue[]) => setDraft({ ...draft, [name]: values });
            return (
              <EuiAccordion
                key={name}
                id={`${id}-${name}`}
                forceState={needle || !collapsed.includes(name) ? 'open' : 'closed'}
                onToggle={(open) => {
                  if (needle) return;
                  setCollapsed(
                    open ? collapsed.filter((key) => key !== name) : [...collapsed, name]
                  );
                }}
                paddingSize="s"
                css={{ marginBlockEnd: euiTheme.size.m }}
                data-test-subj={subj}
                buttonContent={
                  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiTitle size="xs">
                        <h3>{labels[name]}</h3>
                      </EuiTitle>
                    </EuiFlexItem>
                    {selected.length > 0 && (
                      <EuiFlexItem grow={false}>
                        <EuiNotificationBadge color="subdued">
                          {selected.length}
                        </EuiNotificationBadge>
                      </EuiFlexItem>
                    )}
                  </EuiFlexGroup>
                }
              >
                {buckets.length || selected.length ? (
                  <FacetOptions
                    name={name}
                    buckets={buckets}
                    values={selected}
                    onChange={change}
                    formatters={formatters}
                    ebtElement={elements[name]}
                    data-test-subj={subj}
                    search={labels[name].toLowerCase().includes(needle) ? '' : needle}
                    isLoading={isLoading}
                    isFreeText={Boolean(textField)}
                  />
                ) : (
                  !textField && (
                    <EuiText size="s" color="subdued">
                      {name === 'country'
                        ? NO_COUNTRY_VALUES
                        : i18n.translate(
                            'xpack.digitalExperience.overview.filtersFlyout.noValues',
                            {
                              defaultMessage: 'No values in the selected time range',
                            }
                          )}
                    </EuiText>
                  )
                )}
                {textField && (
                  <TextValueInput
                    onAdd={(text) => {
                      if (!selected.some(({ value }) => value === text)) {
                        change(toggleFilterValue(selected, text, false));
                      }
                    }}
                    {...textField}
                    isDisabled={isFull}
                    ebtElement={elements[name]}
                    data-test-subj={`${subj}Text`}
                  />
                )}
                {notes?.[name] && (
                  <EuiText size="xs" color="subdued" data-test-subj={`${subj}Note`}>
                    {notes[name]}
                  </EuiText>
                )}
                {isFull && <FilterLimitNote data-test-subj={`${subj}LimitNote`} />}
              </EuiAccordion>
            );
          })}
        </div>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        {validationError ? (
          <EuiText size="s" color="danger" role="alert">
            {validationError}
          </EuiText>
        ) : (
          preview
        )}
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              flush="both"
              iconType="cross"
              isDisabled={!selectedCount}
              onClick={() => {
                setDraft({});
                extra?.reset();
              }}
              data-test-subj={`${prefix}Reset`}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
                element: actions.ALL_FILTERS_RESET,
              })}
            >
              {i18n.translate('xpack.digitalExperience.overview.filtersFlyout.reset', {
                defaultMessage: 'Clear all',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          {flyoutType === 'push' && (
            <EuiFlexItem grow={false} css={{ marginInlineStart: 'auto' }}>
              <EuiSwitch
                compressed
                label={i18n.translate('xpack.digitalExperience.filters.autoApplyLabel', {
                  defaultMessage: 'Auto-apply',
                })}
                checked={autoApply}
                onChange={(event) => setAutoApply(event.target.checked)}
                data-test-subj={`${prefix}AutoApply`}
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.TOGGLE_AUTO_APPLY,
                  element: actions.ALL_FILTERS,
                })}
              />
            </EuiFlexItem>
          )}
          {!autoApply && (
            <EuiFlexItem
              grow={false}
              css={{
                marginInlineStart: 'auto',
                flexBasis: flyoutType === 'push' ? '100%' : 'auto',
              }}
            >
              <EuiFlexGroup
                alignItems="center"
                justifyContent="flexEnd"
                gutterSize="xs"
                responsive={false}
                wrap
              >
                <EuiButtonEmpty
                  size="s"
                  onClick={onClose}
                  data-test-subj={`${prefix}Cancel`}
                  {...getEbtProps(cancelEvent)}
                >
                  {i18n.translate('xpack.digitalExperience.overview.filtersFlyout.cancel', {
                    defaultMessage: 'Cancel',
                  })}
                </EuiButtonEmpty>
                <EuiButton
                  size="s"
                  fill
                  isDisabled={!canApply}
                  onClick={() => {
                    onApply(draft);
                    if (flyoutType === 'overlay') {
                      onClose();
                    }
                  }}
                  data-test-subj={`${prefix}Apply`}
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                    element: actions.ALL_FILTERS_APPLY,
                  })}
                >
                  {i18n.translate('xpack.digitalExperience.overview.filtersFlyout.apply', {
                    defaultMessage: 'Apply filters',
                  })}
                </EuiButton>
              </EuiFlexGroup>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}
