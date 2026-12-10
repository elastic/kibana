/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiFlexGroup, EuiFlexItem, EuiIcon, EuiPanel } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { oneLine } from './flyout_section';
import type { ServiceRow } from './ownership_model';
import { AgentActionMenu } from '../../components/ui/agent_action_menu';
import type { AgentHandlers } from '../../components/ui/agent_action_menu';

/** Services a GitHub scan found that nobody owns yet (still only suggestions). */
export const countGithubServicesNeedingOwner = (
  rows: ReadonlyArray<Pick<ServiceRow, 'owner' | 'state' | 'sources'>>
): number =>
  rows.filter(
    (row) => !row.owner && row.state === 'suggested' && row.sources.some((s) => /^github$/i.test(s))
  ).length;

/**
 * The one strip above a Teams or Services list: suggestions to review and/or services that need
 * an owner. Always a single row: the text ends in an ellipsis (full text in the title), the
 * actions stay on the right.
 */
export function SuggestionStrip({
  suggestionCount,
  ownerCount,
  onReview,
  findOwners,
}: {
  /** Suggestions waiting; only counted when onReview is given (the Active view). */
  suggestionCount: number;
  /** Services found from GitHub that nobody owns yet. */
  ownerCount: number;
  onReview?: () => void;
  findOwners?: AgentHandlers;
}): React.ReactElement | null {
  const showReview = Boolean(onReview) && suggestionCount > 0;
  const showOwners = Boolean(findOwners) && ownerCount > 0;
  if (!showReview && !showOwners) return null;

  const text =
    showReview && showOwners
      ? i18n.translate('xpack.nightshift.suggestionStrip.both', {
          defaultMessage:
            '{suggestions, plural, one {# suggestion} other {# suggestions}} to review, {owners} from GitHub without an owner',
          values: { suggestions: suggestionCount, owners: ownerCount },
        })
      : showReview
        ? i18n.translate('xpack.nightshift.suggestionStrip.review', {
            defaultMessage: '{count, plural, one {# suggestion} other {# suggestions}} to review',
            values: { count: suggestionCount },
          })
        : i18n.translate('xpack.nightshift.suggestionStrip.owners', {
            defaultMessage:
              '{count, plural, one {# service} other {# services}} found from GitHub {count, plural, one {needs} other {need}} an owner',
            values: { count: ownerCount },
          });

  return (
    <>
      <EuiPanel
        paddingSize="s"
        hasShadow={false}
        hasBorder
        data-test-subj="nightshiftSuggestionStrip"
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="sparkles" color="accent" aria-hidden />
          </EuiFlexItem>
          <EuiFlexItem css={{ minInlineSize: 0 }}>
            <span title={text} css={oneLine} data-test-subj="nightshiftSuggestionStripText">
              {text}
            </span>
          </EuiFlexItem>
          {showOwners ? (
            <EuiFlexItem grow={false}>
              <AgentActionMenu
                onTalk={findOwners!.onTalk}
                onCopy={findOwners!.onCopy}
                button={(toggle) => (
                  <EuiButton
                    size="s"
                    iconType="sparkles"
                    onClick={toggle}
                    data-test-subj="nightshiftSuggestionStripFindOwners"
                  >
                    {i18n.translate('xpack.nightshift.suggestionStrip.findOwners', {
                      defaultMessage: 'Find owners',
                    })}
                  </EuiButton>
                )}
              />
            </EuiFlexItem>
          ) : null}
          {showReview ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill
                onClick={onReview}
                data-test-subj="nightshiftSuggestionStripReview"
              >
                {i18n.translate('xpack.nightshift.suggestionStrip.reviewAction', {
                  defaultMessage: 'Review',
                })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      </EuiPanel>
      <div css={{ blockSize: 12 }} />
    </>
  );
}
