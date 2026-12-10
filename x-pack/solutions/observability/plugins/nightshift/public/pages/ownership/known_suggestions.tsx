/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiNotificationBadge,
  EuiTab,
  EuiTabs,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useSourceResolver } from '../knowledge/wiki/sources';
import { RowDecisions } from './flyout_section';
import type { ListView } from './ownership_model';

/** The Active / Suggestions switch (Active holds confirmed and known rows), the banner and the empty state the two lists share. */

export const ViewSwitch = ({
  view,
  knownCount,
  suggestionsCount,
  onChange,
  testSubject,
}: {
  view: ListView;
  knownCount: number;
  suggestionsCount: number;
  onChange: (view: ListView) => void;
  testSubject: string;
}) => (
  <EuiTabs
    size="m"
    aria-label={i18n.translate('xpack.nightshift.ownershipPages.viewLegend', {
      defaultMessage: 'Active or discovered',
    })}
    data-test-subj={`${testSubject}ViewSwitch`}
  >
    <EuiTab
      isSelected={view === 'known'}
      onClick={() => onChange('known')}
      append={<EuiNotificationBadge color="subdued">{knownCount}</EuiNotificationBadge>}
      data-test-subj={`${testSubject}View-known`}
    >
      {i18n.translate('xpack.nightshift.ownershipPages.active', {
        defaultMessage: 'Active',
      })}
    </EuiTab>
    <EuiTab
      isSelected={view === 'suggestions'}
      onClick={() => onChange('suggestions')}
      append={<EuiNotificationBadge color="subdued">{suggestionsCount}</EuiNotificationBadge>}
      data-test-subj={`${testSubject}View-suggestions`}
    >
      {i18n.translate('xpack.nightshift.ownershipPages.suggestions', {
        defaultMessage: 'Suggestions',
      })}
    </EuiTab>
  </EuiTabs>
);

export interface SourceCount {
  source: string;
  count: number;
}

/** "GitHub 16 · PagerDuty 152 · Rootly 121", each with its logo. */
const SourceCounts = ({ counts }: { counts: SourceCount[] }) => {
  const resolve = useSourceResolver();
  return (
    <>
      {counts.map(({ source, count }, index) => {
        const resolved = resolve(source);
        return (
          <React.Fragment key={source}>
            {index > 0 ? ' · ' : null}
            <EuiIcon type={resolved.icon} size="s" aria-hidden />{' '}
            <span data-test-subj={`nightshiftSuggestionCount-${source}`}>
              {resolved.name} {count}
            </span>
          </React.Fragment>
        );
      })}
    </>
  );
};

const SPARKLES = <EuiIcon type="sparkles" size="xl" color="accent" aria-hidden />;

const MANAGE_TEAMS = i18n.translate('xpack.nightshift.ownershipPages.manageTeams', {
  defaultMessage: 'Manage teams',
});

/** Opens the Nightshift assistant to manage teams; omitted when the agent is unavailable. */
const DiscoverTeamsButton = ({ onDiscover }: { onDiscover?: () => void }) =>
  onDiscover ? (
    <EuiButton
      key="discover"
      iconType="sparkles"
      onClick={onDiscover}
      data-test-subj="nightshiftEmptyDiscoverTeams"
    >
      {MANAGE_TEAMS}
    </EuiButton>
  ) : null;

/** The Suggestions tab with no suggestions at all (not a filter that narrowed some to none). */
export const EmptySuggestions = ({
  noun,
  onDiscover,
}: {
  noun: 'team' | 'service';
  onDiscover?: () => void;
}) => (
  <EuiEmptyPrompt
    paddingSize="m"
    icon={SPARKLES}
    title={
      <h3>
        {i18n.translate('xpack.nightshift.ownershipPages.noSuggestionsYet', {
          defaultMessage: 'No suggestions yet',
        })}
      </h3>
    }
    body={
      <EuiText size="s">
        <p>
          {noun === 'team'
            ? i18n.translate('xpack.nightshift.ownershipPages.noSuggestionsTeamsBody', {
                defaultMessage:
                  'Nightshift will suggest teams as it explores your system: connected sources, your telemetry and investigations. Anything it finds appears here for you to confirm.',
              })
            : i18n.translate('xpack.nightshift.ownershipPages.noSuggestionsServicesBody', {
                defaultMessage:
                  'Nightshift will suggest services as it explores your system: connected sources, your telemetry and investigations. Anything it finds appears here for you to confirm.',
              })}
        </p>
      </EuiText>
    }
    actions={[<DiscoverTeamsButton key="discover" onDiscover={onDiscover} />].filter(Boolean)}
    data-test-subj="nightshiftSuggestionsEmpty"
  />
);

/** Known is empty: say so, and point at what was found elsewhere. */
export const EmptyKnown = ({
  noun,
  total,
  counts,
  onReview,
  onAdd,
  onDiscover,
}: {
  noun: 'team' | 'service';
  total: number;
  counts: SourceCount[];
  onReview: () => void;
  onAdd?: () => void;
  onDiscover?: () => void;
}) => (
  <EuiEmptyPrompt
    iconType={noun === 'team' ? 'users' : 'compute'}
    title={
      <h3>
        {noun === 'team'
          ? i18n.translate('xpack.nightshift.ownershipPages.noTeamsYet', {
              defaultMessage: 'No teams yet',
            })
          : i18n.translate('xpack.nightshift.ownershipPages.noServicesYet', {
              defaultMessage: 'No services yet',
            })}
      </h3>
    }
    body={
      total > 0 ? (
        <EuiText size="s">
          <p>
            {noun === 'team'
              ? i18n.translate('xpack.nightshift.ownershipPages.foundTeams', {
                  defaultMessage: 'We found {count} possible teams in',
                  values: { count: total },
                })
              : i18n.translate('xpack.nightshift.ownershipPages.foundServices', {
                  defaultMessage: 'We found {count} possible services in',
                  values: { count: total },
                })}
          </p>
          <div>
            <SourceCounts counts={counts} />
          </div>
        </EuiText>
      ) : (
        <EuiText size="s">
          <p>
            {i18n.translate('xpack.nightshift.ownershipPages.emptyKnownBody', {
              defaultMessage: 'Confirm suggestions or manage teams to get started.',
            })}
          </p>
        </EuiText>
      )
    }
    actions={[
      ...(total > 0
        ? [
            <EuiButton
              key="review"
              fill
              onClick={onReview}
              data-test-subj="nightshiftReviewSuggestions"
            >
              {i18n.translate('xpack.nightshift.ownershipPages.reviewSuggestions', {
                defaultMessage: 'Review suggestions',
              })}
            </EuiButton>,
          ]
        : []),
      ...(onAdd
        ? [
            <EuiButton key="add" onClick={onAdd} data-test-subj="nightshiftEmptyAdd">
              {noun === 'team'
                ? i18n.translate('xpack.nightshift.ownershipPages.addATeam', {
                    defaultMessage: 'Add a team',
                  })
                : i18n.translate('xpack.nightshift.ownershipPages.addAService', {
                    defaultMessage: 'Add a service',
                  })}
            </EuiButton>,
          ]
        : []),
      ...(total === 0 && onDiscover
        ? [
            <EuiButton
              key="discover"
              iconType="sparkles"
              onClick={onDiscover}
              data-test-subj="nightshiftEmptyDiscoverTeams"
            >
              {MANAGE_TEAMS}
            </EuiButton>,
          ]
        : []),
    ]}
    data-test-subj="nightshiftKnownEmpty"
  />
);

/** Add and Dismiss on a Suggestions row: two small icon buttons with tooltips, one compact line. */
export const SuggestionRowActions = ({
  name,
  onAdd,
  onDismiss,
}: {
  name: string;
  onAdd: () => void;
  onDismiss: () => void;
  /** Kept for callers; the actions are always compact now. */
  compact?: boolean;
}) => <RowDecisions name={name} onAdd={onAdd} onDismiss={onDismiss} />;

/**
 * The bulk bar of a Suggestions table, inline on the "Showing N" row (like the Investigations
 * page's): "N selected", Add selected, Dismiss selected and Clear selection. Hidden with none.
 */
export const SelectionBar = ({
  count,
  onAdd,
  onDismiss,
  onClear,
}: {
  count: number;
  onAdd: () => void;
  onDismiss: () => void;
  onClear: () => void;
}) =>
  count === 0 ? null : (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      wrap={false}
      data-test-subj="nightshiftSelectionBar"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="xs" data-test-subj="nightshiftSelectedCount">
          {i18n.translate('xpack.nightshift.ownershipPages.selectedCount', {
            defaultMessage: '{count} selected',
            values: { count },
          })}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton size="s" iconType="check" onClick={onAdd} data-test-subj="nightshiftAddSelected">
          {i18n.translate('xpack.nightshift.ownershipPages.addSelected', {
            defaultMessage: 'Add selected',
          })}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          size="s"
          color="text"
          iconType="cross"
          onClick={onDismiss}
          data-test-subj="nightshiftDismissSelected"
        >
          {i18n.translate('xpack.nightshift.ownershipPages.dismissSelected', {
            defaultMessage: 'Dismiss selected',
          })}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs">
          <EuiLink onClick={onClear} data-test-subj="nightshiftClearSelection">
            {i18n.translate('xpack.nightshift.ownershipPages.clearSelection', {
              defaultMessage: 'Clear selection',
            })}
          </EuiLink>
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
