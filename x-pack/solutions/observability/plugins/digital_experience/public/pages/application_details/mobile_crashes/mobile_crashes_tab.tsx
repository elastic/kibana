/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup, EuiEmptyPrompt, EuiSpacer } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_CRASHES_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useDateRange } from '../../../hooks/use_date_range';
import { MobileSummariesCallout } from '../mobile_overview/mobile_summaries_callout';
import { MobileToolbar, useMobileFilterState } from '../mobile_overview/mobile_toolbar';
import { useMobileSummariesReady } from '../mobile_overview/use_mobile_summaries_ready';
import type { MobileKpisState } from '../mobile_overview/use_mobile_kpis';
import { CRASH_KIND_LABELS } from './crash_kind_labels';
import { MobileCrashFlyout } from './mobile_crash_flyout';
import { MobileCrashGroupsTable } from './mobile_crash_groups_table';
import { useCrashGroupKind } from './use_crash_group_kind';
import { useMobileCrashGroups } from './use_mobile_crash_groups';

const SUMMARIES_NOT_READY_BODY = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.summariesNotReady.body',
  { defaultMessage: 'The groups show up here as the mobile sessions are built.' }
);

const NOT_FILTERED_BY_SCREEN = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.notFilteredByScreen',
  {
    defaultMessage:
      'The crash groups are not filtered by screen. Clear the screen filter on the Overview to match what you see here.',
  }
);

const KIND_LEGEND = i18n.translate('xpack.digitalExperience.mobile.crashes.kind.legend', {
  defaultMessage: 'Group crashes or freezes',
});

const KIND_TOGGLE_EBT = getEbtProps({
  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
  element: MOBILE_CRASHES_EBT_ELEMENTS.KIND_TOGGLE,
});

const KIND_OPTIONS: Array<
  { id: CrashGroupKind; label: string; 'data-test-subj': string } & typeof KIND_TOGGLE_EBT
> = [
  {
    id: 'crashes',
    label: i18n.translate('xpack.digitalExperience.mobile.crashes.kind.crashes', {
      defaultMessage: 'Crashes',
    }),
    'data-test-subj': 'digitalExperienceMobileCrashKindCrashes',
    ...KIND_TOGGLE_EBT,
  },
  {
    id: 'freezes',
    label: i18n.translate('xpack.digitalExperience.mobile.crashes.kind.freezes', {
      defaultMessage: 'ANRs and hangs',
    }),
    'data-test-subj': 'digitalExperienceMobileCrashKindFreezes',
    ...KIND_TOGGLE_EBT,
  },
];

/**
 * The Crashes tab of a mobile application's page: the toolbar its tabs share, and the crash or
 * freeze groups of the URL's range and filters.
 */
export function MobileCrashesTab({
  serviceName,
  kpisState,
}: {
  serviceName: string;
  /** Fetched by the page, refreshed alongside the crashes. */
  kpisState: MobileKpisState;
}) {
  const { kind, setKind } = useCrashGroupKind();
  const labels = CRASH_KIND_LABELS[kind];
  const { response, lastResponse, isLoading, error, refresh } = useMobileCrashGroups(
    serviceName,
    kind
  );
  const { isFiltered, clearFiltersButton } = useMobileFilterState('crashes');
  const { status: summariesStatus, refresh: refreshSummariesStatus } = useMobileSummariesReady();
  const { start: rangeStart } = useDateRange();
  // In the URL, so a reload or a shared link reopens the group's detail.
  const { value: crashGroup, setValue: setCrashGroup } = useQueryParam('crashGroup');
  const { value: screen } = useQueryParam('screen');
  const refreshAll = () => {
    kpisState.refresh();
    refresh();
    refreshSummariesStatus();
  };

  const renderContent = () => {
    if (error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceMobileCrashesError"
          retryDataTestSubj="digitalExperienceMobileCrashesRetry"
          retryEbtElement={MOBILE_CRASHES_EBT_ELEMENTS.RETRY}
          title={labels.loadError}
          error={error}
          onRetry={refresh}
        />
      );
    }
    const areSummariesReady =
      summariesStatus === undefined || (summariesStatus.installed && !summariesStatus.rebuilding);
    // Not built yet: no groups isn't no crashes, and the callout above says so.
    if (response && response.crashGroups.length === 0 && !areSummariesReady && !isFiltered) {
      return (
        <EuiEmptyPrompt
          data-test-subj="digitalExperienceMobileCrashesSummariesNotReady"
          iconType="clock"
          titleSize="s"
          body={<p>{SUMMARIES_NOT_READY_BODY}</p>}
        />
      );
    }
    if (response && response.crashGroups.length === 0) {
      return (
        <EuiEmptyPrompt
          data-test-subj="digitalExperienceMobileCrashesEmpty"
          iconType={isFiltered ? 'magnify' : 'check'}
          titleSize="s"
          title={<h2>{labels.empty}</h2>}
          body={<p>{isFiltered ? labels.noMatches : labels.emptyBody}</p>}
          actions={clearFiltersButton}
        />
      );
    }
    return (
      <MobileCrashGroupsTable
        crashGroups={response?.crashGroups ?? []}
        isLoading={isLoading}
        onSelect={setCrashGroup}
        kind={kind}
      />
    );
  };

  return (
    <>
      <MobileToolbar
        tab="crashes"
        // What crashed, kept while the list refreshes: crashes sent after the range are listed too.
        filterOptions={lastResponse?.filterOptions}
        environments={lastResponse?.environments}
        isLoading={isLoading}
        onRefresh={refreshAll}
      />
      <EuiSpacer size="m" />
      <MobileSummariesCallout status={summariesStatus} rangeStart={rangeStart} />
      {screen && (
        <>
          <KbnWarningCallout
            data-test-subj="digitalExperienceMobileCrashesNotFilteredByScreen"
            size="s"
            title={NOT_FILTERED_BY_SCREEN}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {!error && response?.isPartial && (
        <>
          <KbnWarningCallout
            data-test-subj="digitalExperienceMobileCrashesPartialAccess"
            size="s"
            title={labels.partialAccess}
          />
          <EuiSpacer size="m" />
        </>
      )}
      <EuiButtonGroup
        legend={KIND_LEGEND}
        type="single"
        buttonSize="compressed"
        options={KIND_OPTIONS}
        idSelected={kind}
        onChange={(id) => setKind(id === 'freezes' ? 'freezes' : 'crashes')}
        data-test-subj="digitalExperienceMobileCrashKind"
      />
      <EuiSpacer size="m" />
      {renderContent()}
      {crashGroup && (
        <MobileCrashFlyout
          serviceName={serviceName}
          fingerprint={crashGroup}
          // The last list, so the header keeps its counts while the list refreshes.
          group={lastResponse?.crashGroups.find(({ fingerprint }) => fingerprint === crashGroup)}
          kind={kind}
          onClose={() => setCrashGroup(undefined)}
        />
      )}
    </>
  );
}
