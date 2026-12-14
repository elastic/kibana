/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import {
  SESSIONS_LIST_MAX_SEARCH_LENGTH,
  type SessionListFacets,
} from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';
import { ANONYMOUS_USER } from '../../../labels';
import { FacetFilter } from '../../../components/facet_filter';
import { SingleSelectFilter } from '../../../components/single_select_filter';
import { useDebouncedText } from '../../../hooks/use_debounced_text';
import type { SessionsListState } from '../hooks/use_sessions_list_query';
import { DURATION_BUCKETS, type SessionsListUrlQuery } from '../../../utils/sessions_list_query';

/** The "any value" option of a facet, which removes its filter. */
const ANY_VALUE = '';

const ANY_LABEL = i18n.translate('xpack.digitalExperience.sessions.filters.anyLabel', {
  defaultMessage: 'Any',
});

type FacetParam = 'browser' | 'os' | 'country' | 'entryPage';

const FACETS: ReadonlyArray<{
  param: FacetParam;
  facet: keyof SessionListFacets;
  label: string;
  ebtElement: string;
}> = [
  {
    param: 'browser',
    facet: 'browsers',
    label: i18n.translate('xpack.digitalExperience.sessions.filters.browserLabel', {
      defaultMessage: 'Browser',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.BROWSER_FILTER,
  },
  {
    param: 'os',
    facet: 'os',
    label: i18n.translate('xpack.digitalExperience.sessions.filters.osLabel', {
      defaultMessage: 'OS',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.OS_FILTER,
  },
  {
    param: 'country',
    facet: 'countries',
    label: i18n.translate('xpack.digitalExperience.sessions.filters.countryLabel', {
      defaultMessage: 'Country',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.COUNTRY_FILTER,
  },
  {
    param: 'entryPage',
    facet: 'entryPages',
    label: i18n.translate('xpack.digitalExperience.sessions.filters.entryPageLabel', {
      defaultMessage: 'Entry page',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.ENTRY_PAGE_FILTER,
  },
];

/** The element and page a link to the list filters the frustrated sessions by. */
const FRUSTRATION_BADGES: ReadonlyArray<{
  param: 'frustrationTarget' | 'frustrationPage';
  dataTestSubj: string;
  ebtElement: string;
  label: (value: string) => string;
}> = [
  {
    param: 'frustrationTarget',
    dataTestSubj: 'digitalExperienceSessionsFrustrationTarget',
    ebtElement: SESSIONS_EBT_ELEMENTS.FRUSTRATION_TARGET_FILTER,
    label: (element) =>
      i18n.translate('xpack.digitalExperience.sessions.filters.frustrationElementBadge', {
        defaultMessage: 'Element: {element}',
        values: { element },
      }),
  },
  {
    param: 'frustrationPage',
    dataTestSubj: 'digitalExperienceSessionsFrustrationPage',
    ebtElement: SESSIONS_EBT_ELEMENTS.FRUSTRATION_PAGE_FILTER,
    label: (page) =>
      i18n.translate('xpack.digitalExperience.sessions.filters.frustrationPageBadge', {
        defaultMessage: 'Page: {page}',
        values: { page },
      }),
  },
];

export function SessionsFilters({
  state,
  facets,
  sessionsWithJsErrors,
  sessionsWithFailedRequests,
  sessionsWithFrustration,
  sessionsWithReplay,
  sessionsWithoutUser,
  hasActiveFilters,
  isLoading,
  formatters,
  onChange,
  onSearch,
  onClear,
}: {
  state: SessionsListState;
  facets: SessionListFacets | undefined;
  /** Shown on the error filters, so users see how many sessions each keeps. */
  sessionsWithJsErrors: number | undefined;
  sessionsWithFailedRequests: number | undefined;
  sessionsWithFrustration: number | undefined;
  sessionsWithReplay: number | undefined;
  sessionsWithoutUser: number | undefined;
  hasActiveFilters: boolean;
  isLoading: boolean;
  formatters: Formatters;
  onChange: (patch: Partial<Record<keyof SessionsListUrlQuery, string | undefined>>) => void;
  onSearch: (search: string) => void;
  onClear: () => void;
}) {
  const [search, setSearch] = useDebouncedText(state.search, onSearch);

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem css={{ minWidth: 240 }}>
        <EuiFieldSearch
          data-test-subj="digitalExperienceSessionsSearch"
          fullWidth
          placeholder={i18n.translate(
            'xpack.digitalExperience.sessions.filters.searchPlaceholder',
            { defaultMessage: 'Search by session ID, user, page, browser, OS or location' }
          )}
          aria-label={i18n.translate('xpack.digitalExperience.sessions.filters.searchAriaLabel', {
            defaultMessage: 'Search sessions',
          })}
          value={search}
          maxLength={SESSIONS_LIST_MAX_SEARCH_LENGTH}
          onChange={(event) => setSearch(event.target.value)}
          // Enter searches at once, without waiting for the debounce.
          onSearch={(value) => onSearch(value)}
          isClearable
          isLoading={isLoading}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFilterGroup>
          <EuiFilterButton
            data-test-subj="digitalExperienceSessionsJsErrorsFilter"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: SESSIONS_EBT_ELEMENTS.ERRORS_FILTER,
            })}
            withNext
            hasActiveFilters={state.withJsErrors}
            numFilters={sessionsWithJsErrors}
            onClick={() => onChange({ withJsErrors: state.withJsErrors ? undefined : 'true' })}
          >
            {i18n.translate('xpack.digitalExperience.sessions.filters.withJsErrorsLabel', {
              defaultMessage: 'JS errors',
            })}
          </EuiFilterButton>
          <EuiFilterButton
            data-test-subj="digitalExperienceSessionsFailedRequestsFilter"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: SESSIONS_EBT_ELEMENTS.FAILED_REQUESTS_FILTER,
            })}
            withNext
            hasActiveFilters={state.withFailedRequests}
            numFilters={sessionsWithFailedRequests}
            onClick={() =>
              onChange({ withFailedRequests: state.withFailedRequests ? undefined : 'true' })
            }
          >
            {i18n.translate('xpack.digitalExperience.sessions.filters.withFailedRequestsLabel', {
              defaultMessage: 'Failed requests',
            })}
          </EuiFilterButton>
          <EuiFilterButton
            data-test-subj="digitalExperienceSessionsFrustrationFilter"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: SESSIONS_EBT_ELEMENTS.FRUSTRATION_FILTER,
            })}
            withNext
            hasActiveFilters={state.withFrustration}
            numFilters={sessionsWithFrustration}
            onClick={() =>
              onChange(
                state.withFrustration
                  ? {
                      withFrustration: undefined,
                      frustrationTarget: undefined,
                      frustrationPage: undefined,
                    }
                  : { withFrustration: 'true' }
              )
            }
          >
            {i18n.translate('xpack.digitalExperience.sessions.filters.withFrustrationLabel', {
              defaultMessage: 'Frustrated',
            })}
          </EuiFilterButton>
          <EuiFilterButton
            data-test-subj="digitalExperienceSessionsReplayFilter"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: SESSIONS_EBT_ELEMENTS.REPLAY_FILTER,
            })}
            withNext
            hasActiveFilters={state.withReplay}
            numFilters={sessionsWithReplay}
            onClick={() => onChange({ withReplay: state.withReplay ? undefined : 'true' })}
          >
            {i18n.translate('xpack.digitalExperience.sessions.filters.withReplayLabel', {
              defaultMessage: 'Has replay',
            })}
          </EuiFilterButton>
          <EuiFilterButton
            data-test-subj="digitalExperienceSessionsWithoutUserFilter"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: SESSIONS_EBT_ELEMENTS.WITHOUT_USER_FILTER,
            })}
            withNext
            hasActiveFilters={state.withoutUser}
            numFilters={sessionsWithoutUser}
            onClick={() => onChange({ withoutUser: state.withoutUser ? undefined : 'true' })}
          >
            {ANONYMOUS_USER}
          </EuiFilterButton>
          <SingleSelectFilter
            data-test-subj="digitalExperienceSessionsDurationFilter"
            ebtElement={SESSIONS_EBT_ELEMENTS.DURATION_FILTER}
            label={i18n.translate('xpack.digitalExperience.sessions.filters.durationLabel', {
              defaultMessage: 'Duration',
            })}
            options={[
              { value: ANY_VALUE, label: ANY_LABEL },
              ...DURATION_BUCKETS.map(({ id, label }) => ({ value: id, label })),
            ]}
            selected={state.duration ?? ANY_VALUE}
            isActive={state.duration !== undefined}
            onChange={(value) => onChange({ duration: value || undefined })}
          />
          {FACETS.map(({ param, facet, label, ebtElement }) => (
            <FacetFilter
              key={param}
              data-test-subj={`digitalExperienceSessionsFacet-${param}`}
              ebtElement={ebtElement}
              label={label}
              buckets={facets?.[facet] ?? []}
              selected={state[param]}
              onChange={(value) => onChange({ [param]: value })}
              formatters={formatters}
              isLoading={isLoading && !facets}
            />
          ))}
        </EuiFilterGroup>
      </EuiFlexItem>
      {FRUSTRATION_BADGES.map(({ param, dataTestSubj, ebtElement, label }) => {
        const value = state[param];
        if (!value) {
          return null;
        }
        const text = label(value);
        return (
          <EuiFlexItem grow={false} key={param}>
            <EuiBadge
              data-test-subj={dataTestSubj}
              color="hollow"
              iconType="cross"
              iconSide="right"
              iconOnClick={() => onChange({ [param]: undefined })}
              iconOnClickAriaLabel={i18n.translate(
                'xpack.digitalExperience.sessions.filters.removeFrustrationBadgeLabel',
                { defaultMessage: 'Remove {filter}', values: { filter: text } }
              )}
              title={text}
              css={{ maxInlineSize: '28em' }}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: ebtElement,
              })}
            >
              {text}
            </EuiBadge>
          </EuiFlexItem>
        );
      })}
      {hasActiveFilters && (
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            data-test-subj="digitalExperienceSessionsClearFilters"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
              element: SESSIONS_EBT_ELEMENTS.CLEAR_FILTERS,
            })}
            size="s"
            iconType="cross"
            onClick={onClear}
          >
            {i18n.translate('xpack.digitalExperience.sessions.filters.clearButtonLabel', {
              defaultMessage: 'Clear filters',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
}
