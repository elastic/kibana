/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { ApdexThreshold } from '../../../../common/apdex';
import { OVERVIEW_FILTER_LABELS } from '../../../../common/describe_overview_filters';
import { WebRatingInfo } from '../../../components/experience_info';
import { EXPERIENCE_LABEL, EXPERIENCE_OPTIONS } from '../../../utils/experience_ratings';
import type { FilterValue } from '../../../../common/filter_values';
import {
  SESSION_FACET_NAMES,
  decodeSessionFacets,
  type SessionFacetName,
} from '../../../../common/session_facets';
import {
  SESSIONS_LIST_MAX_SEARCH_LENGTH,
  type SessionListResponse,
} from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';
import { ApplicationTabToolbar } from '../../../components/application_tab_toolbar';
import {
  FacetButtons,
  FacetPills,
  FILTERS_TOO_LONG,
  limitFilters,
  type FacetConfig,
} from '../../../components/facet_controls';
import { SingleSelectFilter } from '../../../components/single_select_filter';
import { useDebouncedText } from '../../../hooks/use_debounced_text';
import { useEnvironment } from '../../../hooks/use_environment';
import { useFilterFlyout } from '../../../hooks/use_filter_flyout';
import { useFittingCount } from '../../../hooks/use_fitting_count';
import { ANONYMOUS_USER } from '../../../labels';
import { SavedViewsMenu } from '../../application_details/otel_overview/components/saved_views_menu';
import type { SessionsListState } from '../hooks/use_sessions_list_query';
import type { SessionsListUrlQuery } from '../../../utils/sessions_list_query';
import {
  DURATION_LABEL,
  DURATION_OPTIONS,
  EXPERIENCE_FILTER_OPTIONS,
  REPLAY_LABEL,
  SessionsFiltersFlyout,
  exceedsFacetLimit,
  facetPatch,
  sessionOptions,
} from './sessions_filters_flyout';

const CONFIG: FacetConfig<SessionFacetName> = {
  prefix: 'digitalExperienceSessions',
  buttonPrefix: 'digitalExperienceSessionsFacet',
  names: SESSION_FACET_NAMES,
  pinned: ['browser', 'country', 'appVersion', 'entryPage'],
  labels: {
    ...OVERVIEW_FILTER_LABELS,
    entryPage: i18n.translate('xpack.digitalExperience.sessions.filters.entryPageLabel', {
      defaultMessage: 'Entry page',
    }),
  },
  elements: {
    browser: SESSIONS_EBT_ELEMENTS.BROWSER_FILTER,
    os: SESSIONS_EBT_ELEMENTS.OS_FILTER,
    device: SESSIONS_EBT_ELEMENTS.DEVICE_FILTER,
    country: SESSIONS_EBT_ELEMENTS.COUNTRY_FILTER,
    appVersion: SESSIONS_EBT_ELEMENTS.APP_VERSION_FILTER,
    entryPage: SESSIONS_EBT_ELEMENTS.ENTRY_PAGE_FILTER,
  },
  actions: SESSIONS_EBT_ELEMENTS,
};

const FILTER_BADGES: ReadonlyArray<{
  param:
    | 'frustrationTarget'
    | 'frustrationPage'
    | 'visitedPage'
    | 'failedRequestPage'
    | 'exitPage'
    | 'sessionIds'
    | 'duration'
    | 'experience'
    | 'withReplay'
    | 'withoutUser';
  dataTestSubj: string;
  ebtElement: string;
  /** Its text, from its value and the sessions the list found, once it found them. */
  label: (value: string, found?: number) => string;
  /** A hint beyond its text, when there is one. */
  hint?: (value: string, found?: number) => string | undefined;
}> = [
  {
    param: 'duration',
    dataTestSubj: 'digitalExperienceSessionsPill-duration',
    ebtElement: SESSIONS_EBT_ELEMENTS.DURATION_FILTER,
    label: (duration) =>
      i18n.translate('xpack.digitalExperience.sessions.filters.durationPillLabel', {
        defaultMessage: 'Duration: {duration}',
        values: {
          duration: DURATION_OPTIONS.find(({ value }) => value === duration)?.label ?? duration,
        },
      }),
  },
  {
    param: 'experience',
    dataTestSubj: 'digitalExperienceSessionsPill-experience',
    ebtElement: SESSIONS_EBT_ELEMENTS.EXPERIENCE_FILTER,
    label: (rating) =>
      i18n.translate('xpack.digitalExperience.sessions.filters.experiencePillLabel', {
        defaultMessage: 'Experience: {rating}',
        values: {
          rating: EXPERIENCE_OPTIONS.find(({ value }) => value === rating)?.label ?? rating,
        },
      }),
  },
  {
    param: 'withReplay',
    dataTestSubj: 'digitalExperienceSessionsPill-withReplay',
    ebtElement: SESSIONS_EBT_ELEMENTS.REPLAY_FILTER,
    label: () => REPLAY_LABEL,
  },
  {
    param: 'withoutUser',
    dataTestSubj: 'digitalExperienceSessionsPill-withoutUser',
    ebtElement: SESSIONS_EBT_ELEMENTS.WITHOUT_USER_FILTER,
    label: () => ANONYMOUS_USER,
  },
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
  {
    param: 'visitedPage',
    dataTestSubj: 'digitalExperienceSessionsVisitedPage',
    ebtElement: SESSIONS_EBT_ELEMENTS.VISITED_PAGE_FILTER,
    label: (page) =>
      i18n.translate('xpack.digitalExperience.sessions.filters.visitedPageBadge', {
        defaultMessage: 'Viewed: {page}',
        values: { page },
      }),
  },
  {
    param: 'failedRequestPage',
    dataTestSubj: 'digitalExperienceSessionsFailedRequestPage',
    ebtElement: SESSIONS_EBT_ELEMENTS.FAILED_REQUEST_PAGE_FILTER,
    label: (page) =>
      i18n.translate('xpack.digitalExperience.sessions.filters.failedRequestPageBadge', {
        defaultMessage: 'Failed request on: {page}',
        values: { page },
      }),
  },
  {
    param: 'exitPage',
    dataTestSubj: 'digitalExperienceSessionsExitPage',
    ebtElement: SESSIONS_EBT_ELEMENTS.EXIT_PAGE_FILTER,
    label: (page) =>
      i18n.translate('xpack.digitalExperience.sessions.filters.exitPageBadge', {
        defaultMessage: 'Exit page: {page}',
        values: { page },
      }),
  },
  {
    param: 'sessionIds',
    dataTestSubj: 'digitalExperienceSessionsPill-sessionIds',
    ebtElement: SESSIONS_EBT_ELEMENTS.SESSION_IDS_FILTER,
    // The list finds a session once it is summarized, so the newest of a journey's can be missing.
    label: (ids, found) => {
      const count = ids.split(',').length;
      return found !== undefined && found < count
        ? i18n.translate('xpack.digitalExperience.sessions.filters.sessionIdsPillPartialLabel', {
            defaultMessage:
              'From a journey: {found} of {count, plural, one {# session} other {# sessions}}',
            values: { found, count },
          })
        : i18n.translate('xpack.digitalExperience.sessions.filters.sessionIdsPillLabel', {
            defaultMessage: 'From a journey: {count, plural, one {# session} other {# sessions}}',
            values: { count },
          });
    },
    hint: (ids, found) =>
      found !== undefined && found < ids.split(',').length
        ? i18n.translate('xpack.digitalExperience.sessions.filters.sessionIdsPillPartialHint', {
            defaultMessage:
              'The list shows the sessions that are summarized, in its time range and filters: a session the journey read can still be waiting to be summarized.',
          })
        : undefined,
  },
];

export function SessionsFilters({
  serviceName,
  state,
  response,
  hasActiveFilters,
  isLoading,
  formatters,
  apdexThreshold,
  onChange,
  onSearch,
  onClear,
  onRefresh,
  actions,
}: {
  serviceName: string;
  state: SessionsListState;
  response?: SessionListResponse;
  hasActiveFilters: boolean;
  isLoading: boolean;
  formatters: Formatters;
  /** The application's T, which the web rating rule in the Experience filter's info uses. */
  apdexThreshold?: ApdexThreshold;
  onChange: (patch: Partial<Record<keyof SessionsListUrlQuery, string | undefined>>) => void;
  onSearch: (search: string) => void;
  onClear: () => void;
  onRefresh: () => void;
  actions?: React.ReactNode;
}) {
  const [search, setSearch] = useDebouncedText(state.search, onSearch);
  const flyout = useFilterFlyout();
  const [tooLong, setTooLong] = useState(false);
  const { environment } = useEnvironment();
  const filters = useMemo(() => decodeSessionFacets(state), [state]);
  const facets = response?.facets;
  const options = facets && sessionOptions(facets);
  const pinned = CONFIG.pinned.filter(
    (name) => !options || options[name].length || filters[name]?.length
  );
  const controls = ['duration', 'experience', 'withReplay', ...pinned] as const;
  const { count, containerRef, isWrapped } = useFittingCount({
    total: flyout.showQuickFilters ? controls.length : 0,
    wrapBelow: 2,
    resetKey: JSON.stringify([
      pinned,
      filters,
      environment,
      state.duration,
      state.experience,
      state.withReplay,
      Boolean(actions),
    ]),
  });
  const shown = limitFilters(
    controls,
    {
      ...filters,
      duration: Boolean(state.duration),
      experience: Boolean(state.experience),
      withReplay: state.withReplay,
    },
    count
  );
  const setFilter = (name: SessionFacetName, values: FilterValue[]) => {
    const next = { ...filters, [name]: values };
    const invalid = exceedsFacetLimit(next);
    setTooLong(invalid);
    if (!invalid) onChange(facetPatch(next));
  };
  const shared = { config: CONFIG, filters, options, isLoading };
  const views = <SavedViewsMenu sessions={state} />;

  return (
    <>
      <ApplicationTabToolbar
        environments={response?.environments}
        isLoading={isLoading}
        onRefresh={onRefresh}
        actions={actions}
        containerRef={containerRef}
        isFiltersOnOwnRow={isWrapped}
        showFilters={flyout.showQuickFilters}
        leading={
          <EuiFlexItem css={{ minInlineSize: 240 }}>
            <EuiFieldSearch
              data-test-subj="digitalExperienceSessionsSearch"
              compressed
              fullWidth
              placeholder={i18n.translate(
                'xpack.digitalExperience.sessions.filters.searchPlaceholder',
                { defaultMessage: 'Search user, page, session ID' }
              )}
              aria-label={i18n.translate(
                'xpack.digitalExperience.sessions.filters.searchAriaLabel',
                {
                  defaultMessage: 'Search sessions',
                }
              )}
              value={search}
              maxLength={SESSIONS_LIST_MAX_SEARCH_LENGTH}
              onChange={(event) => setSearch(event.target.value)}
              // Enter searches at once, without waiting for the debounce.
              onSearch={(value) => onSearch(value)}
              isClearable
              isLoading={isLoading}
            />
          </EuiFlexItem>
        }
        filters={
          <>
            <FacetButtons
              {...shared}
              names={pinned.filter((name) => shown.includes(name))}
              additionalCount={
                Number(Boolean(state.duration)) +
                Number(Boolean(state.experience)) +
                Number(state.withReplay)
              }
              setFilter={setFilter}
              onOpenAllFilters={() => {
                setTooLong(false);
                flyout.open();
              }}
              formatters={formatters}
            >
              {shown.includes('duration') && (
                <SingleSelectFilter
                  data-test-subj="digitalExperienceSessionsDurationFilter"
                  ebtElement={SESSIONS_EBT_ELEMENTS.DURATION_FILTER}
                  label={DURATION_LABEL}
                  options={DURATION_OPTIONS}
                  selected={state.duration ?? ''}
                  isActive={state.duration !== undefined}
                  onChange={(value) => onChange({ duration: value || undefined })}
                />
              )}
              {shown.includes('experience') && (
                <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
                  <EuiFlexItem grow={false}>
                    <SingleSelectFilter
                      data-test-subj="digitalExperienceSessionsExperienceFilter"
                      ebtElement={SESSIONS_EBT_ELEMENTS.EXPERIENCE_FILTER}
                      label={EXPERIENCE_LABEL}
                      options={EXPERIENCE_FILTER_OPTIONS}
                      selected={state.experience ?? ''}
                      isActive={state.experience !== undefined}
                      onChange={(value) => onChange({ experience: value || undefined })}
                    />
                  </EuiFlexItem>
                  {apdexThreshold && (
                    <EuiFlexItem grow={false}>
                      <WebRatingInfo thresholdMs={apdexThreshold.thresholdMs} />
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              )}
              {shown.includes('withReplay') && (
                <EuiFilterButton
                  data-test-subj="digitalExperienceSessionsReplayFilter"
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                    element: SESSIONS_EBT_ELEMENTS.REPLAY_FILTER,
                  })}
                  iconType="play"
                  hasActiveFilters={state.withReplay}
                  isToggle
                  isSelected={state.withReplay}
                  onClick={() => onChange({ withReplay: state.withReplay ? undefined : 'true' })}
                >
                  {REPLAY_LABEL}
                </EuiFilterButton>
              )}
            </FacetButtons>
            {views}
          </>
        }
      >
        {hasActiveFilters && (
          <FacetPills
            {...shared}
            setFilter={setFilter}
            onClear={() => {
              setTooLong(false);
              onClear();
            }}
            showClear
          >
            {FILTER_BADGES.map(({ param, dataTestSubj, ebtElement, label, hint }) => {
              const value = state[param];
              if (!value) {
                return null;
              }
              // While the list loads, a badge does not know what it found.
              const found = isLoading ? undefined : response?.total;
              const text = label(String(value), found);
              const hintText = hint?.(String(value), found);
              return (
                <EuiFlexItem grow={false} key={param} css={{ maxInlineSize: '100%' }}>
                  <EuiBadge
                    data-test-subj={dataTestSubj}
                    color="hollow"
                    iconType="cross"
                    iconSide="right"
                    iconOnClick={() => onChange({ [param]: undefined })}
                    iconOnClickAriaLabel={i18n.translate(
                      'xpack.digitalExperience.sessions.filters.removeFilterBadgeLabel',
                      { defaultMessage: 'Remove {filter}', values: { filter: text } }
                    )}
                    title={hintText ? `${text}. ${hintText}` : text}
                    css={{ maxInlineSize: 'min(28em, 100%)' }}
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
          </FacetPills>
        )}
      </ApplicationTabToolbar>
      {tooLong && (
        <EuiText size="s" color="danger" role="alert">
          {FILTERS_TOO_LONG}
        </EuiText>
      )}
      {flyout.isOpen && (
        <SessionsFiltersFlyout
          {...shared}
          environments={response?.environments}
          views={views}
          serviceName={serviceName}
          state={state}
          total={response?.total}
          formatters={formatters}
          onChange={onChange}
          flyout={flyout}
        />
      )}
    </>
  );
}
