/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { useHistory } from 'react-router-dom';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';
import { learnedInPath, reviewPath, sourceLabel } from '../../data/source_scan/scan_summary';
import { useScans } from '../../data/source_scan/use_scans';

export const SCAN_CARD_MAX = 3;
export const SCAN_CARD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const SCAN_CARD_DISMISSED_KEY = 'nightshift.scanCard.dismissed';

const readDismissed = (): string[] => {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(SCAN_CARD_DISMISSED_KEY) ?? '[]'
    );
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

/** Finished scans from the last week that nobody dismissed, newest first, at most three. */
export const pickScanCards = (
  scans: SourceScanStatus[],
  dismissed: readonly string[],
  now: number = Date.now()
): SourceScanStatus[] =>
  scans
    .filter(
      (scan) =>
        scan.state === 'done' &&
        !dismissed.includes(scan.scan_id) &&
        now - Date.parse(scan.finished_at ?? scan.started_at) <= SCAN_CARD_WINDOW_MS
    )
    .sort(
      (a, b) =>
        Date.parse(b.finished_at ?? b.started_at) - Date.parse(a.finished_at ?? a.started_at)
    )
    .slice(0, SCAN_CARD_MAX);

const Stat = ({ value, label }: { value: number; label: string }) => (
  <EuiFlexItem grow={false}>
    <EuiText size="s">
      <strong>{value}</strong> {label}
    </EuiText>
  </EuiFlexItem>
);

/** One compact "What we learned from GitHub" card per recent finished scan. */
export function ScanLearnedCards(): React.ReactElement | null {
  const history = useHistory();
  const { connectors } = useScans();
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
  const dismiss = useCallback((scanId: string) => {
    setDismissed((current) => [...current, scanId]);
    try {
      window.localStorage.setItem(
        SCAN_CARD_DISMISSED_KEY,
        JSON.stringify([...readDismissed(), scanId])
      );
    } catch {
      // The card stays hidden for this page view.
    }
  }, []);

  const cards = pickScanCards(
    connectors.map(({ latest }) => latest),
    dismissed
  );
  if (cards.length === 0) return null;

  return (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
      {cards.map((scan) => {
        const wiki = scan.counts.wiki_entries_new + scan.counts.wiki_entries_updated;
        return (
          <EuiFlexItem key={scan.scan_id} data-test-subj={`nightshiftScanCard-${scan.scan_id}`}>
            <EuiPanel paddingSize="s" hasShadow={false} hasBorder>
              <EuiFlexGroup alignItems="center" gutterSize="m" wrap responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">
                    <strong>
                      {i18n.translate('xpack.nightshift.scanCard.title', {
                        defaultMessage: 'What we learned from {source}',
                        values: { source: sourceLabel(scan.source) },
                      })}
                    </strong>
                  </EuiText>
                </EuiFlexItem>
                <Stat
                  value={scan.counts.teams}
                  label={i18n.translate('xpack.nightshift.scanCard.teams', {
                    defaultMessage: 'teams',
                  })}
                />
                <Stat
                  value={scan.counts.services}
                  label={i18n.translate('xpack.nightshift.scanCard.services', {
                    defaultMessage: 'services',
                  })}
                />
                <Stat
                  value={wiki}
                  label={i18n.translate('xpack.nightshift.scanCard.wiki', {
                    defaultMessage: 'wiki entries',
                  })}
                />
                <Stat
                  value={scan.counts.services_needing_owner}
                  label={i18n.translate('xpack.nightshift.scanCard.needOwner', {
                    defaultMessage: 'need an owner',
                  })}
                />
                <EuiFlexItem grow />
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="s"
                    onClick={() => history.push(learnedInPath(scan.scan_id))}
                    data-test-subj={`nightshiftScanCardSeeFound-${scan.scan_id}`}
                  >
                    {i18n.translate('xpack.nightshift.scanCard.seeFound', {
                      defaultMessage: 'See what we found',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    onClick={() => history.push(reviewPath(scan))}
                    data-test-subj={`nightshiftScanCardReview-${scan.scan_id}`}
                  >
                    {i18n.translate('xpack.nightshift.scanCard.review', {
                      defaultMessage: 'Review suggestions',
                    })}
                  </EuiButton>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonIcon
                    iconType="cross"
                    color="text"
                    aria-label={i18n.translate('xpack.nightshift.scanCard.dismiss', {
                      defaultMessage: 'Dismiss',
                    })}
                    onClick={() => dismiss(scan.scan_id)}
                    data-test-subj={`nightshiftScanCardDismiss-${scan.scan_id}`}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiPanel>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
}
