/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useCallback } from 'react';
import type { CaseUI } from '../../../../common/ui/types';
import { ObservablesTable } from '../../observables/observables_table';
import type { ObservablesList } from '../../observables/use_observables_list';
import type { OnUpdateFields } from '../types';
import { OBSERVABLES_TAB } from '../../user_actions/translations';
import { AttachmentAccordion } from './attachment_accordion';

export const OBSERVABLES_FILTER_ID = 'observables';

interface CaseViewObservablesProps {
  caseData: CaseUI;
  /** The case's observables a page at a time, filtered by the search. */
  list: ObservablesList;
  searchTerm?: string;
  onUpdateField: (args: OnUpdateFields) => void;
  isOpen?: boolean;
  onToggle?: (isOpen: boolean) => void;
}

export const CaseViewObservables = ({
  caseData,
  list,
  searchTerm,
  onUpdateField,
  isOpen,
  onToggle,
}: CaseViewObservablesProps) => {
  const onExtractObservablesChanged = useCallback(
    (isOn: boolean) => {
      onUpdateField({
        key: 'settings',
        value: { ...caseData.settings, extractObservables: isOn },
      });
    },
    [caseData.settings, onUpdateField]
  );

  // While searching or filtering, the count is the matches, as for the other attachments.
  const isFiltered = Boolean(searchTerm) || list.selectedTypeKeys.length > 0;
  const count = isFiltered
    ? list.total
    : (caseData.totalObservables ?? caseData.observables.length);

  return (
    <AttachmentAccordion
      id="observables"
      title={OBSERVABLES_TAB}
      count={count}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <ObservablesTable
        caseData={caseData}
        list={list}
        onExtractObservablesChanged={onExtractObservablesChanged}
      />
    </AttachmentAccordion>
  );
};

CaseViewObservables.displayName = 'CaseViewObservables';
