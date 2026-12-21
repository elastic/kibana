/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { OVERVIEW_FILTER_LABELS } from '../../common/describe_overview_filters';
import type { OverviewFilterName, OverviewFilters } from '../../common/overview_filters';

/**
 * Says which of the Overview's selected filters a tab doesn't apply, so its numbers are not taken
 * for the filtered ones. The selection stays in the URL, so the Overview applies it again on the
 * way back. Nothing when every selected filter applies.
 */
export function UnappliedFiltersNote({
  tab,
  filters,
  appliedFilters,
  reason,
  'data-test-subj': dataTestSubj,
}: {
  /** The name of the tab, as in "doesn't apply to {tab}". */
  tab: string;
  filters: OverviewFilters;
  /** The filters the tab applies. */
  appliedFilters: readonly OverviewFilterName[];
  /** Why the others can't apply, e.g. that the tab's events carry no URL. */
  reason: string;
  'data-test-subj': string;
}) {
  const unapplied = (Object.keys(filters) as OverviewFilterName[]).filter(
    (name) => (filters[name] ?? []).length > 0 && !appliedFilters.includes(name)
  );
  if (unapplied.length === 0) {
    return null;
  }
  return (
    <EuiText size="xs" color="subdued" data-test-subj={dataTestSubj}>
      {i18n.translate('xpack.digitalExperience.unappliedFilters.note', {
        defaultMessage:
          '{filters} {count, plural, one {is} other {are}} not applied to {tab}: {reason}',
        values: {
          filters: unapplied.map((name) => OVERVIEW_FILTER_LABELS[name]).join(', '),
          count: unapplied.length,
          tab,
          reason,
        },
      })}
    </EuiText>
  );
}
