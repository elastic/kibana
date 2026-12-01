/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import {
  PEOPLE_EMPTY_BODY,
  PEOPLE_EMPTY_TITLE,
  PEOPLE_LOAD_ERROR,
  PEOPLE_SEARCH_PLACEHOLDER,
  PEOPLE_SHOWN,
  PEOPLE_TELEMETRY_UNAVAILABLE,
} from '../translations';
import { filterPeopleBySearch } from './build_people_rows';
import { PeopleTable } from './people_table';
import type { PersonRow } from './types';
import type { People } from './use_people';

export interface PeopleTabProps {
  readonly people: People;
  readonly onOpenPerson: (row: PersonRow) => void;
  readonly onViewAgents: (row: PersonRow) => void;
}

/** The People tab: one row per person using an AI tool, with a search box. */
export const PeopleTab = ({ people, onOpenPerson, onViewAgents }: PeopleTabProps) => {
  const [search, setSearch] = useState('');
  const shownRows = useMemo(() => filterPeopleBySearch(people.rows, search), [people.rows, search]);

  if (people.isError) return <KbnDangerCallout announceOnMount title={PEOPLE_LOAD_ERROR} />;
  if (!people.isLoading && people.rows.length === 0) {
    return (
      <EuiEmptyPrompt
        iconType="users"
        title={<h2>{PEOPLE_EMPTY_TITLE}</h2>}
        body={<p>{PEOPLE_EMPTY_BODY}</p>}
        data-test-subj="aiSecurityPeopleEmpty"
      />
    );
  }
  return (
    <>
      {people.telemetryUnavailable && (
        <>
          <KbnWarningCallout announceOnMount size="s" title={PEOPLE_TELEMETRY_UNAVAILABLE} />
          <EuiSpacer size="s" />
        </>
      )}
      <EuiPanel hasBorder>
        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
          <EuiFlexItem>
            <EuiFieldSearch
              fullWidth
              incremental
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={PEOPLE_SEARCH_PLACEHOLDER}
              aria-label={PEOPLE_SEARCH_PLACEHOLDER}
              data-test-subj="aiSecurityPeopleSearch"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued" data-test-subj="aiSecurityPeopleShown">
              {PEOPLE_SHOWN(shownRows.length, people.rows.length)}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <PeopleTable
          rows={shownRows}
          loading={people.isLoading}
          onOpenPerson={onOpenPerson}
          onViewAgents={onViewAgents}
        />
      </EuiPanel>
    </>
  );
};
