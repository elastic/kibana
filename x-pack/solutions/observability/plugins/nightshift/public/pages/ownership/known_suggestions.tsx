/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiCallOut,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useSourceResolver } from '../knowledge/wiki/sources';
import { RowDecisions, oneLine } from './flyout_section';
import type { ListView } from './ownership_model';

/** The Known / Suggestions switch, the banner and the empty state the two lists share. */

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
  <EuiButtonGroup
    legend={i18n.translate('xpack.nightshift.ownershipPages.viewLegend', {
      defaultMessage: 'Known or suggested',
    })}
    buttonSize="compressed"
    idSelected={view}
    onChange={(id) => onChange(id as ListView)}
    options={[
      {
        id: 'known',
        label: i18n.translate('xpack.nightshift.ownershipPages.known', {
          defaultMessage: 'Known ({count})',
          values: { count: knownCount },
        }),
        'data-test-subj': `${testSubject}View-known`,
      },
      {
        id: 'suggestions',
        label: i18n.translate('xpack.nightshift.ownershipPages.suggestions', {
          defaultMessage: 'Suggestions ({count})',
          values: { count: suggestionsCount },
        }),
        'data-test-subj': `${testSubject}View-suggestions`,
      },
    ]}
    data-test-subj={`${testSubject}ViewSwitch`}
  />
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

/** One line above a Known list that has suggestions waiting. */
export const SuggestionsBanner = ({
  total,
  counts,
  onReview,
}: {
  total: number;
  counts: SourceCount[];
  onReview: () => void;
}) => {
  const text = i18n.translate('xpack.nightshift.ownershipPages.banner', {
    defaultMessage: '{count, plural, one {# suggestion} other {# suggestions}} found in',
    values: { count: total },
  });
  return (
    <EuiCallOut size="s" iconType="sparkles" data-test-subj="nightshiftSuggestionsBanner">
      {/* One line in any width: the text ends in an ellipsis, Review stays at the end. */}
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
        <EuiFlexItem css={{ minInlineSize: 0 }}>
          <span title={text} css={oneLine} data-test-subj="nightshiftSuggestionsBannerText">
            {text} {counts.length > 0 ? <SourceCounts counts={counts} /> : null}
          </span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            onClick={onReview}
            data-test-subj="nightshiftSuggestionsBannerReview"
          >
            {i18n.translate('xpack.nightshift.ownershipPages.review', { defaultMessage: 'Review' })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiCallOut>
  );
};

/** Known is empty: say so, and point at what was found elsewhere. */
export const EmptyKnown = ({
  noun,
  total,
  counts,
  onReview,
  onAdd,
}: {
  noun: 'team' | 'service';
  total: number;
  counts: SourceCount[];
  onReview: () => void;
  onAdd?: () => void;
}) => (
  <EuiEmptyPrompt
    iconType={noun === 'team' ? 'users' : 'compute'}
    title={
      <h3>
        {noun === 'team'
          ? i18n.translate('xpack.nightshift.ownershipPages.noTeamsYet', {
              defaultMessage: 'No confirmed teams yet',
            })
          : i18n.translate('xpack.nightshift.ownershipPages.noServicesYet', {
              defaultMessage: 'No known services yet',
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
      ) : undefined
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
    ]}
    data-test-subj="nightshiftKnownEmpty"
  />
);

/** Add, Dismiss, and Add selected for a Suggestions table. */
export const SuggestionRowActions = ({
  name,
  onAdd,
  onDismiss,
  compact = false,
}: {
  name: string;
  onAdd: () => void;
  onDismiss: () => void;
  /** Two small icon buttons, for a narrow list. */
  compact?: boolean;
}) =>
  compact ? (
    <RowDecisions name={name} onAdd={onAdd} onDismiss={onDismiss} />
  ) : (
    <EuiFlexGroup gutterSize="xs" responsive={false} justifyContent="flexEnd">
      <EuiFlexItem grow={false}>
        <EuiButton size="s" onClick={onAdd} data-test-subj={`nightshiftSuggestionAdd-${name}`}>
          {i18n.translate('xpack.nightshift.ownershipPages.add', { defaultMessage: 'Add' })}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="s"
          color="text"
          onClick={onDismiss}
          data-test-subj={`nightshiftSuggestionDismiss-${name}`}
        >
          {i18n.translate('xpack.nightshift.ownershipPages.dismiss', { defaultMessage: 'Dismiss' })}
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
  );

export const AddSelectedButton = ({ count, onClick }: { count: number; onClick: () => void }) => (
  <EuiButton
    size="s"
    fill
    iconType="plus"
    isDisabled={count === 0}
    onClick={onClick}
    data-test-subj="nightshiftAddSelected"
  >
    {i18n.translate('xpack.nightshift.ownershipPages.addSelected', {
      defaultMessage: 'Add selected ({count})',
      values: { count },
    })}
  </EuiButton>
);
