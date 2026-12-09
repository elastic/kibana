/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { EuiIcon } from '@elastic/eui';
import type { LearnedInKind } from '@kbn/nightshift-investigations-plugin/common';
import { FilterDropdown, type FilterDropdownOption } from './filter_dropdown';
import { useFilterEmptyStates } from './filter_empty_states';
import {
  KIND_LABELS,
  KIND_ROW,
  LEARNED_IN_KIND_VALUES,
  LEARNED_IN_LABEL,
  RUN_ROW,
  fromRows,
  toRows,
} from '../knowledge/wiki/learned_in';
import {
  countOfKind,
  recentOfKind,
  useDebounced,
  useLearnedInRuns,
} from '../knowledge/wiki/use_learned_in';

const KIND_ICON: Record<LearnedInKind, string> = {
  investigation: 'search',
  scan: 'radar',
  chat: 'comment',
};

/**
 * The "Learned in: Any" filter the wiki, Teams and Services share: which Nightshift work wrote the
 * knowledge. Rows by kind first (with counts), then the five most recent investigations, scans and
 * chats; typing in the search box asks the server, so it scales to thousands of investigations.
 */
export const LearnedInFilter = ({
  runIds,
  kinds,
  onChange,
  kindCounts,
  labelOfRun,
  testSubject,
}: {
  runIds: readonly string[];
  kinds: readonly LearnedInKind[];
  onChange: (runIds: string[], kinds: LearnedInKind[]) => void;
  /** Entries per kind in the list this filter narrows; the server's totals are used without it. */
  kindCounts?: Partial<Record<LearnedInKind, number>>;
  /** The name of a picked run that the recent list does not hold. */
  labelOfRun?: (id: string) => string | undefined;
  testSubject: string;
}) => {
  const [open, setOpen] = useState(false);
  const empty = useFilterEmptyStates();
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search);
  const { data, isFetching } = useLearnedInRuns({ query: debounced, enabled: open });
  const searching = debounced.trim().length > 0;
  const runs = useMemo(() => data?.runs ?? [], [data]);

  const options = useMemo(() => {
    const picked = new Set(runIds);
    const rows: FilterDropdownOption[] = [];
    const runRow = (run: (typeof runs)[number], withKind = false): FilterDropdownOption => ({
      value: `${RUN_ROW}${run.id}`,
      label: run.label,
      count: run.count,
      hint: withKind ? KIND_LABELS[run.kind].one : undefined,
      icon: <EuiIcon type={KIND_ICON[run.kind]} size="s" aria-hidden />,
    });
    if (searching) {
      rows.push(...runs.map((run) => runRow(run, true)));
    } else {
      for (const kind of LEARNED_IN_KIND_VALUES) {
        const count = kindCounts?.[kind] ?? countOfKind(runs, kind);
        if (count > 0 || kinds.includes(kind)) {
          rows.push({
            value: `${KIND_ROW}${kind}`,
            label: KIND_LABELS[kind].all,
            count,
            icon: <EuiIcon type={KIND_ICON[kind]} size="s" aria-hidden />,
          });
        }
      }
      for (const kind of LEARNED_IN_KIND_VALUES) {
        const recent = recentOfKind(runs, kind);
        if (recent.length > 0) {
          rows.push(
            { value: `heading-${kind}`, label: KIND_LABELS[kind].recent, heading: true },
            ...recent.map((run) => runRow(run))
          );
        }
      }
    }
    // A picked run the list does not show still has a row, so the button can name it.
    for (const id of picked) {
      if (!rows.some((row) => row.value === `${RUN_ROW}${id}`)) {
        rows.unshift({ value: `${RUN_ROW}${id}`, label: labelOfRun?.(id) ?? id });
      }
    }
    return rows;
  }, [runs, searching, runIds, kinds, kindCounts, labelOfRun]);

  return (
    <FilterDropdown
      bare
      multiple
      wide
      searchable
      emptyState={empty.learnedIn}
      label={LEARNED_IN_LABEL}
      options={options}
      values={toRows(runIds, kinds)}
      isLoading={isFetching && open}
      onSearchChange={setSearch}
      onOpenChange={(isOpen) => {
        setOpen(isOpen);
        if (!isOpen) {
          setSearch('');
        }
      }}
      onChangeMany={(rows) => {
        const next = fromRows(rows);
        onChange(next.runIds, next.kinds);
      }}
      onClear={() => onChange([], [])}
      testSubject={testSubject}
    />
  );
};
