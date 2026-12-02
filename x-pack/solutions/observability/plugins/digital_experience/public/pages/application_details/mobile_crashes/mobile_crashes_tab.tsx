/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup, EuiEmptyPrompt, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import { MOBILE_MAX_CRASH_DELAY_HOURS } from '../../../../common/sessions';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { MOBILE_CRASHES_EBT_ELEMENTS } from '../../../ebt_constants';
import { useQueryParam } from '../../../hooks/use_query_param';
import { MobileToolbar, useMobileFilters } from '../mobile_overview/mobile_toolbar';
import type { MobileKpisState } from '../mobile_overview/use_mobile_kpis';
import { MobileCrashFlyout } from './mobile_crash_flyout';
import { MobileCrashGroupsTable } from './mobile_crash_groups_table';
import { useCrashGroupKind } from './use_crash_group_kind';
import { useMobileCrashGroups } from './use_mobile_crash_groups';

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.crashes.loadError', {
  defaultMessage: 'Could not load the crashes',
});

const PARTIAL_ACCESS_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.partialAccess',
  {
    defaultMessage:
      "You can't read all of the mobile logs and traces indices, so crashes may be missing and the New badges may be wrong. Ask an administrator for read access to them.",
  }
);

const NO_CRASHES_TITLE = i18n.translate('xpack.digitalExperience.mobile.crashes.empty.title', {
  defaultMessage: 'No crashes',
});

const NO_CRASHES_BODY = i18n.translate('xpack.digitalExperience.mobile.crashes.empty.body', {
  defaultMessage:
    'EDOT Android and EDOT iOS reported no crash for this application in the selected time range. A crash is sent when the app is opened again; one sent more than {hours} hours after it happened is not shown.',
  values: { hours: MOBILE_MAX_CRASH_DELAY_HOURS },
});

const NO_MATCHES_BODY = i18n.translate('xpack.digitalExperience.mobile.crashes.noMatches.body', {
  defaultMessage:
    'No crash of this application matches the selected environment, OS and release. Clear the filters, or try a wider time range.',
});

const FREEZES_LOAD_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.freezes.loadError',
  { defaultMessage: 'Could not load the ANRs and hangs' }
);

const NO_FREEZES_TITLE = i18n.translate('xpack.digitalExperience.mobile.freezes.empty.title', {
  defaultMessage: 'No ANRs or hangs',
});

const NO_FREEZES_BODY = i18n.translate('xpack.digitalExperience.mobile.freezes.empty.body', {
  defaultMessage:
    'EDOT Android and EDOT iOS reported no ANR or hang for this application in the selected time range.',
});

const NO_FREEZE_MATCHES_BODY = i18n.translate(
  'xpack.digitalExperience.mobile.freezes.noMatches.body',
  {
    defaultMessage:
      'No ANR or hang of this application matches the selected environment, OS and release. Clear the filters, or try a wider time range.',
  }
);

const LABELS: Readonly<
  Record<CrashGroupKind, { loadError: string; empty: string; emptyBody: string; noMatches: string }>
> = {
  crashes: {
    loadError: LOAD_ERROR_TITLE,
    empty: NO_CRASHES_TITLE,
    emptyBody: NO_CRASHES_BODY,
    noMatches: NO_MATCHES_BODY,
  },
  freezes: {
    loadError: FREEZES_LOAD_ERROR_TITLE,
    empty: NO_FREEZES_TITLE,
    emptyBody: NO_FREEZES_BODY,
    noMatches: NO_FREEZE_MATCHES_BODY,
  },
};

const KIND_LEGEND = i18n.translate('xpack.digitalExperience.mobile.crashes.kind.legend', {
  defaultMessage: 'Group crashes or freezes',
});

const KIND_OPTIONS: Array<{ id: CrashGroupKind; label: string; 'data-test-subj': string }> = [
  {
    id: 'crashes',
    label: i18n.translate('xpack.digitalExperience.mobile.crashes.kind.crashes', {
      defaultMessage: 'Crashes',
    }),
    'data-test-subj': 'digitalExperienceMobileCrashKindCrashes',
  },
  {
    id: 'freezes',
    label: i18n.translate('xpack.digitalExperience.mobile.crashes.kind.freezes', {
      defaultMessage: 'ANRs and hangs',
    }),
    'data-test-subj': 'digitalExperienceMobileCrashKindFreezes',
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
  const labels = LABELS[kind];
  const { response, lastResponse, isLoading, error, refresh } = useMobileCrashGroups(
    serviceName,
    kind
  );
  const { isFiltered, clearFiltersButton } = useMobileFilters();
  // In the URL, so a reload or a shared link reopens the group's detail.
  const { value: crashGroup, setValue: setCrashGroup } = useQueryParam('crashGroup');
  const refreshAll = () => {
    kpisState.refresh();
    refresh();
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
        kpis={kpisState.kpis}
        // What crashed, kept while the list refreshes: crashes sent after the range are listed too.
        releaseOptions={{ buckets: lastResponse?.releases }}
        osOptions={{ buckets: lastResponse?.osNames }}
        environmentOptions={{ environments: lastResponse?.environments }}
        isLoading={isLoading}
        onRefresh={refreshAll}
      />
      <EuiSpacer size="m" />
      {!error && response?.isPartial && (
        <>
          <KbnWarningCallout
            data-test-subj="digitalExperienceMobileCrashesPartialAccess"
            size="s"
            title={PARTIAL_ACCESS_TITLE}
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
