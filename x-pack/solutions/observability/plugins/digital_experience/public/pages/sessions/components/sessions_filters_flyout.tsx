/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import { isEqual } from 'lodash';
import {
  EuiCheckbox,
  EuiFormRow,
  EuiLoadingSpinner,
  EuiSelect,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  encodeSessionFacets,
  SESSION_FACETS_PARAM_MAX_LENGTH,
  type SessionFacetFilters,
  type SessionFacetName,
} from '../../../../common/session_facets';
import type { SessionListFacets } from '../../../../common/sessions';
import { FILTERS_TOO_LONG, type FacetProps } from '../../../components/facet_controls';
import { FacetFlyout } from '../../../components/facet_flyout';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { SEARCH_DEBOUNCE_MS } from '../../../hooks/use_debounced_text';
import { useEqualValue } from '../../../hooks/use_equal_value';
import { useFilterDraft, type FilterFlyout } from '../../../hooks/use_filter_flyout';
import type { Formatters } from '../../../hooks/use_formatters';
import { EXPERIENCE_LABEL, EXPERIENCE_OPTIONS } from '../../../utils/experience_ratings';
import { DURATION_BUCKETS, type SessionsListUrlQuery } from '../../../utils/sessions_list_query';
import { useSessionsList } from '../hooks/sessions_list_request';
import type { SessionsListState } from '../hooks/use_sessions_list_query';

export const DURATION_LABEL = i18n.translate(
  'xpack.digitalExperience.sessions.filters.durationLabel',
  {
    defaultMessage: 'Duration',
  }
);
export const REPLAY_LABEL = i18n.translate(
  'xpack.digitalExperience.sessions.filters.withReplayLabel',
  {
    defaultMessage: 'Replay',
  }
);
/** The option of a single-select filter that doesn't narrow the sessions. */
const ANY_LABEL = i18n.translate('xpack.digitalExperience.sessions.filters.anyLabel', {
  defaultMessage: 'Any',
});

export const DURATION_OPTIONS = [
  { value: '', label: ANY_LABEL },
  ...DURATION_BUCKETS.map(({ id, label }) => ({ value: id, label })),
];

export const EXPERIENCE_FILTER_OPTIONS = [{ value: '', label: ANY_LABEL }, ...EXPERIENCE_OPTIONS];

/** A change can move a selection between a scalar param and the multi-value one. */
export const facetPatch = (filters: SessionFacetFilters) => ({
  browser: undefined,
  os: undefined,
  device: undefined,
  country: undefined,
  appVersion: undefined,
  entryPage: undefined,
  facets: undefined,
  ...encodeSessionFacets(filters),
});

export const sessionOptions = (facets: SessionListFacets) => ({
  browser: facets.browsers,
  os: facets.os,
  device: facets.devices,
  country: facets.countries,
  appVersion: facets.appVersions,
  entryPage: facets.entryPages,
});

export const exceedsFacetLimit = (filters: SessionFacetFilters) =>
  (encodeSessionFacets(filters).facets?.length ?? 0) > SESSION_FACETS_PARAM_MAX_LENGTH;

const matching = (count: number) =>
  i18n.translate('xpack.digitalExperience.sessions.filters.matchingLabel', {
    defaultMessage: '{count, plural, one {# matching session} other {# matching sessions}}',
    values: { count },
  });

export function SessionsFiltersFlyout({
  state,
  total,
  serviceName,
  onChange,
  ...props
}: FacetProps<SessionFacetName> & {
  state: SessionsListState;
  environments?: string[];
  views: React.ReactNode;
  total?: number;
  serviceName: string;
  formatters: Formatters;
  onChange: (patch: Partial<Record<keyof SessionsListUrlQuery, string | undefined>>) => void;
  flyout: FilterFlyout;
}) {
  const [duration, setDuration] = useFilterDraft(state.duration);
  const [experience, setExperience] = useFilterDraft(state.experience);
  const [withReplay, setWithReplay] = useFilterDraft(state.withReplay);
  const [draft, setDraft] = useFilterDraft(props.filters);
  const id = useGeneratedHtmlId({ prefix: 'sessionsReplay' });
  const extraDirty =
    duration !== state.duration ||
    experience !== state.experience ||
    withReplay !== state.withReplay;
  const patch = facetPatch(draft);
  const dirty = extraDirty || !isEqual(patch, facetPatch(props.filters));
  const tooLong = exceedsFacetLimit(draft);
  const current = useEqualValue({
    ...state,
    ...patch,
    duration,
    experience,
    withReplay,
    page: 0,
  });
  const [settled, setSettled] = useState<SessionsListState>();
  useDebounce(() => setSettled(current), SEARCH_DEBOUNCE_MS, [current]);
  const enabled = !props.flyout.autoApply && dirty && !tooLong && settled === current;
  const {
    value: response,
    loading,
    error,
  } = useSessionsList({
    serviceName,
    state: current,
    preview: true,
    isEnabled: enabled,
  });
  const preview = enabled && !loading && !error ? response : undefined;
  const count = dirty ? preview?.total : props.isLoading ? undefined : total;
  return (
    <FacetFlyout
      {...props}
      tab="sessions"
      draft={draft}
      setDraft={setDraft}
      options={preview ? sessionOptions(preview.facets) : props.options}
      isLoading={dirty ? !preview : props.isLoading}
      validationError={tooLong ? FILTERS_TOO_LONG : undefined}
      onApply={() =>
        onChange({
          ...patch,
          duration,
          experience,
          withReplay: withReplay ? 'true' : undefined,
        })
      }
      extra={{
        draftKey: JSON.stringify([duration, experience, withReplay]),
        count: Number(Boolean(duration)) + Number(Boolean(experience)) + Number(withReplay),
        isDirty: extraDirty,
        reset: () => {
          setDuration(undefined);
          setExperience(undefined);
          setWithReplay(false);
        },
        render: (search) => {
          const showDuration = [DURATION_LABEL, ...DURATION_OPTIONS.map(({ label }) => label)].some(
            (label) => label.toLowerCase().includes(search)
          );
          const showExperience = [
            EXPERIENCE_LABEL,
            ...EXPERIENCE_OPTIONS.map(({ label }) => label),
          ].some((label) => label.toLowerCase().includes(search));
          const showReplay = REPLAY_LABEL.toLowerCase().includes(search);
          if (!showDuration && !showExperience && !showReplay) return null;
          return (
            <>
              {showDuration && (
                <EuiFormRow label={DURATION_LABEL} fullWidth>
                  <EuiSelect
                    compressed
                    fullWidth
                    value={duration ?? ''}
                    options={DURATION_OPTIONS.map(({ value, label }) => ({ value, text: label }))}
                    onChange={(event) =>
                      setDuration(
                        DURATION_BUCKETS.find(({ id: key }) => key === event.target.value)?.id
                      )
                    }
                    data-test-subj="digitalExperienceSessionsFiltersFlyout-duration"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                      element: SESSIONS_EBT_ELEMENTS.DURATION_FILTER,
                    })}
                  />
                </EuiFormRow>
              )}
              {showExperience && (
                <EuiFormRow label={EXPERIENCE_LABEL} fullWidth>
                  <EuiSelect
                    compressed
                    fullWidth
                    value={experience ?? ''}
                    options={EXPERIENCE_FILTER_OPTIONS.map(({ value, label }) => ({
                      value,
                      text: label,
                    }))}
                    onChange={(event) =>
                      setExperience(
                        EXPERIENCE_OPTIONS.find(({ value }) => value === event.target.value)?.value
                      )
                    }
                    data-test-subj="digitalExperienceSessionsFiltersFlyout-experience"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                      element: SESSIONS_EBT_ELEMENTS.EXPERIENCE_FILTER,
                    })}
                  />
                </EuiFormRow>
              )}
              {showReplay && (
                <EuiFormRow>
                  <EuiCheckbox
                    id={id}
                    checked={withReplay}
                    onChange={(event) => setWithReplay(event.target.checked)}
                    label={i18n.translate(
                      'xpack.digitalExperience.sessions.filters.hasReplayLabel',
                      { defaultMessage: 'With replay' }
                    )}
                    data-test-subj="digitalExperienceSessionsFiltersFlyout-withReplay"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                      element: SESSIONS_EBT_ELEMENTS.REPLAY_FILTER,
                    })}
                  />
                </EuiFormRow>
              )}
            </>
          );
        },
      }}
      preview={
        <>
          <EuiText
            size="s"
            aria-live="polite"
            data-test-subj="digitalExperienceSessionsFilterPreview"
          >
            {enabled && error ? (
              i18n.translate('xpack.digitalExperience.sessions.filters.previewErrorMessage', {
                defaultMessage: 'Preview unavailable',
              })
            ) : count !== undefined ? (
              matching(count)
            ) : (
              <EuiLoadingSpinner size="s" />
            )}
          </EuiText>
          <EuiSpacer size="s" />
        </>
      }
    />
  );
}
