/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiNotificationBadge,
  EuiSpacer,
  EuiText,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useRef } from 'react';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import { useConnectedSources } from './connected_sources';
import { ago } from './freshness';
import { oneLine, RowDecisions, shrinkable } from './flyout_section';
import { useOpenObject, useOpenSuggestion } from './object_flyout';
import type { ObjectRef } from './object_navigation';
import { suggestionSource } from './suggestion_flyout';
import type { SuggestionView } from './suggestions';
import type { SameAsRow } from './same_as';
import { SameAsGroup } from './same_as_group';
import { asyncAnswersFor, FIELD_LABELS } from './to_confirm';
import { useRunDecisions } from './use_run_decisions';

const SERVICE_ROW_LABEL = i18n.translate('xpack.nightshift.suggestionsTab.service', {
  defaultMessage: 'Service',
});
const VALUE_COLUMN = i18n.translate('xpack.nightshift.suggestionsTab.valueColumn', {
  defaultMessage: 'Value',
});
const SERVICES_GROUP_LABEL = i18n.translate('xpack.nightshift.suggestionsTab.servicesGroup', {
  defaultMessage: 'Services',
});

/** What the row is about: the field's name, or "Service" for a team's suggested service. */
const labelOf = (view: SuggestionView) =>
  view.field === 'services' ? SERVICE_ROW_LABEL : (FIELD_LABELS[view.field] ?? view.field);

/** A group's heading: "Services" for a team's suggested services, else the field's name. */
const groupLabelOf = (field: string) =>
  field === 'services' ? SERVICES_GROUP_LABEL : (FIELD_LABELS[field] ?? field);

/** The rows by what they are about, services first, then fields as they first appear. */
export const groupSuggestions = (
  rows: readonly SuggestionView[]
): Array<{ field: string; items: SuggestionView[] }> => {
  const groups = new Map<string, SuggestionView[]>();
  for (const row of rows) {
    groups.set(row.field, [...(groups.get(row.field) ?? []), row]);
  }
  return [...groups.entries()]
    .map(([field, items]) => ({ field, items }))
    .sort((a, b) => Number(b.field === 'services') - Number(a.field === 'services'));
};

/** "Current → Suggested", or just the suggested value when nothing is set. */
export const suggestionValue = (view: SuggestionView): string =>
  view.current
    ? i18n.translate('xpack.nightshift.suggestionsTab.change', {
        defaultMessage: '{current} → {suggested}',
        values: { current: view.current, suggested: view.suggested },
      })
    : view.suggested;

/**
 * The Suggestions tab of a team or service: everything a source suggested about it, grouped by
 * what it is about (Services, Owner, Slack ...), each group a section that folds, one line per
 * suggestion (current → suggested, who found it, when) with Accept and Dismiss. Accept all covers
 * every group; a group of several has its own. A row opens the suggestion's detail in the flyout.
 */
export const SuggestionsTab = ({
  target,
  suggestions,
  canManage,
  focusGroup,
  sameAs = [],
}: {
  target: ObjectRef;
  suggestions: readonly SuggestionView[];
  canManage: boolean;
  /** Other records that may be this one ("Same as?"), shown first as their own group. */
  sameAs?: readonly SameAsRow[];
  /** A group to scroll to when the tab opens (the Services tab's "Review" sends `services`). */
  focusGroup?: string;
}) => {
  const focusRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    focusRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [focusGroup]);
  const { resolve, toConnector } = useConnectedSources();
  const actions = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const open = useOpenSuggestion(target);
  const openObject = useOpenObject();
  // A service's own "self" suggestion is Confirm in the header, not a row.
  const rows = suggestions.filter(({ field }) => field !== 'self');

  const decide = (items: readonly SuggestionView[], accept: boolean) =>
    runDecisions(
      items,
      (view) => {
        const answers = asyncAnswersFor(view.item, actions);
        return (accept ? answers.yes : answers.no).run();
      },
      (count) =>
        accept
          ? i18n.translate('xpack.nightshift.suggestionsTab.accepted', {
              defaultMessage: 'Accepted {count, plural, one {# suggestion} other {# suggestions}}',
              values: { count },
            })
          : i18n.translate('xpack.nightshift.suggestionsTab.dismissed', {
              defaultMessage: 'Dismissed {count, plural, one {# suggestion} other {# suggestions}}',
              values: { count },
            })
    );

  const sameAsGroup =
    sameAs.length > 0 ? (
      <SameAsGroup
        rows={sameAs}
        canManage={canManage}
        testSubject={`nightshiftSameAs-${target.kind}`}
      />
    ) : null;

  if (rows.length === 0 && sameAsGroup) {
    return <div data-test-subj="nightshiftSuggestionsTab">{sameAsGroup}</div>;
  }
  if (rows.length === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="nightshiftSuggestionsEmpty">
        {i18n.translate('xpack.nightshift.suggestionsTab.empty', {
          defaultMessage: 'No suggestions',
        })}
      </EuiText>
    );
  }

  /** A group's columns: a column every row of the group leaves empty is left out. */
  const columnsFor = (
    field: string,
    items: readonly SuggestionView[]
  ): Array<EuiBasicTableColumn<SuggestionView>> => [
    {
      name: field === 'services' ? SERVICE_ROW_LABEL : VALUE_COLUMN,
      truncateText: true,
      render: (view: SuggestionView) => {
        const text = suggestionValue(view);
        return (
          <EuiLink
            onClick={() => {
              // Suggested services open the service flyout (inherit); other fields open suggestion detail.
              if (view.field === 'services') {
                openObject({ kind: 'service', id: view.objectId });
                return;
              }
              open(view);
            }}
            css={oneLine}
            title={text}
            data-test-subj={`nightshiftSuggestionOpen-${view.key}`}
          >
            {text}
          </EuiLink>
        );
      },
    },
    ...(items.some((view) => view.source)
      ? [
          {
            name: i18n.translate('xpack.nightshift.suggestionsTab.source', {
              defaultMessage: 'Source',
            }),
            width: '130px',
            render: (view: SuggestionView) => {
              const source = suggestionSource(view, resolve, toConnector);
              return (
                <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
                  <EuiFlexItem grow={false}>
                    <EuiIcon type={source.logo} size="s" aria-hidden />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false} css={shrinkable}>
                    <span css={oneLine} title={source.label}>
                      {source.label}
                    </span>
                  </EuiFlexItem>
                </EuiFlexGroup>
              );
            },
          } as EuiBasicTableColumn<SuggestionView>,
        ]
      : []),
    ...(items.some((view) => view.seenAt)
      ? [
          {
            name: i18n.translate('xpack.nightshift.suggestionsTab.when', {
              defaultMessage: 'When',
            }),
            width: '90px',
            render: (view: SuggestionView) => (view.seenAt ? ago(view.seenAt) : '—'),
          } as EuiBasicTableColumn<SuggestionView>,
        ]
      : []),
    ...(canManage
      ? [
          {
            name: '',
            width: '64px',
            align: 'right',
            render: (view: SuggestionView) => (
              <RowDecisions
                name={view.key}
                verb="accept"
                label={
                  view.field === 'services' ? view.suggested : `${labelOf(view)} ${view.suggested}`
                }
                onAdd={() => decide([view], true)}
                onDismiss={() => decide([view], false)}
              />
            ),
          } as EuiBasicTableColumn<SuggestionView>,
        ]
      : []),
  ];

  const groups = groupSuggestions(rows);
  const acceptAllLabel = (count: number) =>
    i18n.translate('xpack.nightshift.suggestionsTab.acceptAll', {
      defaultMessage: 'Accept all ({count})',
      values: { count },
    });

  return (
    <div data-test-subj="nightshiftSuggestionsTab">
      {sameAsGroup ? (
        <>
          {sameAsGroup}
          <EuiSpacer size="l" />
        </>
      ) : null}
      {/* With several groups, one Accept all over them; with one, it is on the group's row. */}
      {canManage && groups.length > 1 ? (
        <>
          <EuiFlexGroup justifyContent="flexEnd" responsive={false} gutterSize="none">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="check"
                onClick={() => decide(rows, true)}
                data-test-subj="nightshiftAcceptAllSuggestions"
              >
                {acceptAllLabel(rows.length)}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
        </>
      ) : null}
      {groups.map(({ field, items }, index) => (
        <div
          key={field}
          ref={field === focusGroup ? focusRef : undefined}
          data-test-subj={`nightshiftSuggestionsGroup-${field}`}
        >
          {index > 0 ? <EuiSpacer size="l" /> : null}
          <EuiAccordion
            id={`nightshiftSuggestionsGroup-${target.kind}-${target.id}-${field}`}
            initialIsOpen
            paddingSize="none"
            buttonContent={
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">
                    <strong>{groupLabelOf(field)}</strong>
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiNotificationBadge
                    size="s"
                    color="subdued"
                    data-test-subj={`nightshiftSuggestionsGroupCount-${field}`}
                  >
                    {items.length}
                  </EuiNotificationBadge>
                </EuiFlexItem>
              </EuiFlexGroup>
            }
            extraAction={
              canManage && (groups.length === 1 || items.length > 1) ? (
                <EuiButtonEmpty
                  size="xs"
                  iconType="check"
                  onClick={() => decide(items, true)}
                  data-test-subj={
                    groups.length === 1
                      ? 'nightshiftAcceptAllSuggestions'
                      : `nightshiftAcceptGroup-${field}`
                  }
                >
                  {acceptAllLabel(items.length)}
                </EuiButtonEmpty>
              ) : undefined
            }
          >
            <EuiSpacer size="s" />
            <EuiBasicTable<SuggestionView>
              tableLayout="auto"
              compressed
              items={items}
              itemId="key"
              columns={columnsFor(field, items)}
              tableCaption={groupLabelOf(field)}
              rowProps={(view) => ({
                'data-test-subj': `nightshiftSuggestionRow-${view.key}`,
              })}
            />
          </EuiAccordion>
        </div>
      ))}
    </div>
  );
};
