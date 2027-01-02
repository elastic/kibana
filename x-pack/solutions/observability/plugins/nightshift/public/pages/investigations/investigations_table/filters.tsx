/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import type { Query } from '@elastic/eui';
import { EuiBadge } from '@elastic/eui';
import {
  SelectableFilterPopover,
  StandardFilterOption,
  useContentListItems,
} from '@kbn/content-list';
import { useActiveFilters, type FieldDefinition } from '@kbn/content-list-provider';
import { filter } from '@kbn/content-list-toolbar';
import { SEVERITY_COLORS, SEVERITY_LABELS } from '@kbn/agentic-investigations-common';
import {
  INVESTIGATION_SEVERITIES,
  type InvestigationMetadataStatus,
} from '@kbn/agentic-investigations-plugin/common';
import {
  useCanManageInvestigations,
  useSuggestUserProfiles,
  useUserProfiles,
} from '@kbn/agentic-investigations-plugin/public';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import {
  ASSIGNEE_FILTER_ID,
  ENTITY_FILTER_ID,
  SEVERITY_FILTER_ID,
  STATUS_FILTER_ID,
  UNASSIGNED_FILTER_VALUE,
  getIncludedValues,
  isInvestigationTableItem,
} from '../../../data/investigations/investigations_table_data_source';
import { TABLE_TRANSLATIONS as t } from './translations';

interface FilterProps {
  query: Query;
  onChange?: (query: Query) => void;
}

const STATUS_OPTIONS: Array<{ key: InvestigationMetadataStatus; label: string }> = [
  { key: 'open', label: t.statusOpen },
  { key: 'closed', label: t.statusClosed },
];

const SEVERITY_OPTIONS = [...INVESTIGATION_SEVERITIES].reverse().map((severity) => ({
  key: severity,
  label: SEVERITY_LABELS[severity],
  data: { severity },
}));

const ASSIGNEE_SUGGESTIONS = 100;

const Tagged = ({ detail, children }: { detail: string; children: React.ReactNode }) => (
  <span
    {...getEbtProps({
      action: NIGHTSHIFT_EBT_ACTIONS.FILTER_INVESTIGATIONS,
      element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
      detail,
    })}
  >
    {children}
  </span>
);

const StatusFilterComponent = (props: FilterProps) => (
  <Tagged detail={STATUS_FILTER_ID}>
    <SelectableFilterPopover
      {...props}
      fieldName={STATUS_FILTER_ID}
      title={t.filterStatus}
      options={STATUS_OPTIONS}
      hideSearch
      renderOption={(option, { isActive }) => (
        <StandardFilterOption isActive={isActive}>{option.label}</StandardFilterOption>
      )}
      data-test-subj="nightshiftInvestigationsTableStatusFilter"
    />
  </Tagged>
);

// ponytail: collects the entities seen in this session, so filtering does not drop options;
// replace with the impacted entities endpoint (elastic/kibana#312941), which returns every entity
// in the window.
const ImpactFilterComponent = (props: FilterProps) => {
  const { items } = useContentListItems();
  const [entities, setEntities] = useState<string[]>([]);
  useEffect(() => {
    setEntities((known) => {
      const seen = items
        .filter(isInvestigationTableItem)
        .flatMap(({ investigation }) =>
          (investigation.impact?.entities ?? []).map(({ name, id }) => name ?? id)
        );
      const added = [...new Set(seen)].filter((entity) => !known.includes(entity));
      return added.length ? [...known, ...added].sort((a, b) => a.localeCompare(b)) : known;
    });
  }, [items]);

  return (
    <Tagged detail={ENTITY_FILTER_ID}>
      <SelectableFilterPopover
        {...props}
        fieldName={ENTITY_FILTER_ID}
        title={t.filterImpact}
        options={entities.map((entity) => ({ key: entity, label: entity }))}
        emptyMessage={t.noServices}
        renderOption={(option, { isActive }) => (
          <StandardFilterOption isActive={isActive}>{option.label}</StandardFilterOption>
        )}
        data-test-subj="nightshiftInvestigationsTableImpactFilter"
      />
    </Tagged>
  );
};

const SeverityFilterComponent = (props: FilterProps) => (
  <Tagged detail={SEVERITY_FILTER_ID}>
    <SelectableFilterPopover
      {...props}
      fieldName={SEVERITY_FILTER_ID}
      title={t.filterSeverity}
      options={SEVERITY_OPTIONS}
      hideSearch
      renderOption={(option, { isActive }) => (
        <StandardFilterOption isActive={isActive}>
          <EuiBadge color={option.data ? SEVERITY_COLORS[option.data.severity] : 'hollow'}>
            {option.label}
          </EuiBadge>
        </StandardFilterOption>
      )}
      data-test-subj="nightshiftInvestigationsTableSeverityFilter"
    />
  </Tagged>
);

// ponytail: the popover searches only the loaded users; a server-side user search needs a custom
// popover, because SelectableFilterPopover has no search callback.
const AssigneeFilterComponent = (props: FilterProps) => {
  const canManage = useCanManageInvestigations();
  const suggestions = useSuggestUserProfiles('', {
    size: ASSIGNEE_SUGGESTIONS,
    enabled: canManage,
  });
  const selected = useUserProfiles({
    uids: getIncludedValues(useActiveFilters(), ASSIGNEE_FILTER_ID).filter(
      (uid) => uid !== UNASSIGNED_FILTER_VALUE
    ),
    enabled: canManage,
  });
  if (!canManage) {
    return null;
  }
  const suggestedUids = new Set((suggestions.data ?? []).map(({ uid }) => uid));
  const profiles = [
    ...(suggestions.data ?? []),
    ...(selected.data ?? []).filter(({ uid }) => !suggestedUids.has(uid)),
  ];

  return (
    <Tagged detail={ASSIGNEE_FILTER_ID}>
      <SelectableFilterPopover
        {...props}
        fieldName={ASSIGNEE_FILTER_ID}
        title={t.filterAssignee}
        options={[
          { key: UNASSIGNED_FILTER_VALUE, label: t.unassigned },
          ...profiles.map(({ uid, user }) => ({
            key: uid,
            label: user.full_name || user.username,
          })),
        ]}
        isLoading={suggestions.isLoading}
        renderOption={(option, { isActive }) => (
          <StandardFilterOption isActive={isActive}>{option.label}</StandardFilterOption>
        )}
        data-test-subj="nightshiftInvestigationsTableAssigneeFilter"
      />
    </Tagged>
  );
};

const customFilter = (component: React.ComponentType<FilterProps>) =>
  filter.createComponent({
    resolve: () => ({ type: 'custom_component' as const, component }),
  });

export const StatusFilter = customFilter(StatusFilterComponent);
export const ImpactFilter = customFilter(ImpactFilterComponent);
export const SeverityFilter = customFilter(SeverityFilterComponent);
export const AssigneeFilter = customFilter(AssigneeFilterComponent);

const identityField = (fieldName: string): FieldDefinition => ({
  fieldName,
  resolveIdToDisplay: (id) => id,
  resolveDisplayToId: (display) => display,
});

const optionsField = (
  fieldName: string,
  options: ReadonlyArray<{ key: string; label: string }>
): FieldDefinition => ({
  fieldName,
  resolveIdToDisplay: (id) => options.find(({ key }) => key === id)?.label ?? id,
  resolveDisplayToId: (display) => options.find(({ label }) => label === display)?.key,
});

export const INVESTIGATIONS_TABLE_FIELDS: FieldDefinition[] = [
  optionsField(STATUS_FILTER_ID, STATUS_OPTIONS),
  identityField(ENTITY_FILTER_ID),
  optionsField(SEVERITY_FILTER_ID, SEVERITY_OPTIONS),
  {
    ...identityField(ASSIGNEE_FILTER_ID),
    resolveIdToDisplay: (id) => (id === UNASSIGNED_FILTER_VALUE ? t.unassigned : id),
    resolveDisplayToId: (display) => (display === t.unassigned ? UNASSIGNED_FILTER_VALUE : display),
  },
];
