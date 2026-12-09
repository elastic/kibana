/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { makeConnectorScans, makeScan } from '../../data/source_scan/test_utils';
import { useScans } from '../../data/source_scan/use_scans';
import {
  pickScanCards,
  ScanLearnedCards,
  SCAN_CARD_DISMISSED_KEY,
  SCAN_CARD_MAX,
} from './scan_learned_cards';

jest.mock('../../data/source_scan/use_scans', () => ({ useScans: jest.fn() }));

const DAY = 24 * 60 * 60 * 1000;
const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

const renderCards = (scans: ReturnType<typeof makeScan>[]) => {
  (useScans as jest.Mock).mockReturnValue({ connectors: scans.map((s) => makeConnectorScans(s)) });
  const history = createMemoryHistory();
  render(
    <I18nProvider>
      <Router history={history}>
        <ScanLearnedCards />
      </Router>
    </I18nProvider>
  );
  return history;
};

describe('ScanLearnedCards', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows a card with the counts and links for a scan finished this week', () => {
    const history = renderCards([
      makeScan({
        counts: {
          teams: 5,
          services: 40,
          services_needing_owner: 7,
          wiki_entries_new: 3,
          wiki_entries_updated: 2,
        },
      }),
    ]);
    const card = screen.getByTestId('nightshiftScanCard-scan-1');
    expect(card).toHaveTextContent('What we learned from GitHub');
    expect(card).toHaveTextContent('5 teams');
    expect(card).toHaveTextContent('40 services');
    expect(card).toHaveTextContent('5 wiki entries');
    expect(card).toHaveTextContent('7 need an owner');
    fireEvent.click(screen.getByTestId('nightshiftScanCardSeeFound-scan-1'));
    expect(history.location.pathname + history.location.search).toBe(
      '/knowledge/wiki?learned_in=scan-1'
    );
    fireEvent.click(screen.getByTestId('nightshiftScanCardReview-scan-1'));
    expect(history.location.search).toContain('view=suggestions');
  });

  it('dismisses a card and remembers it', () => {
    renderCards([makeScan()]);
    fireEvent.click(screen.getByTestId('nightshiftScanCardDismiss-scan-1'));
    expect(screen.queryByTestId('nightshiftScanCard-scan-1')).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(SCAN_CARD_DISMISSED_KEY) ?? '[]')).toEqual([
      'scan-1',
    ]);
  });

  it('stays hidden when the scan was dismissed before', () => {
    window.localStorage.setItem(SCAN_CARD_DISMISSED_KEY, JSON.stringify(['scan-1']));
    renderCards([makeScan()]);
    expect(screen.queryByTestId('nightshiftScanCard-scan-1')).not.toBeInTheDocument();
  });
});

describe('pickScanCards', () => {
  it('keeps finished scans from the last 7 days, newest first, at most 3', () => {
    const scans = [
      makeScan({ scan_id: 'old', finished_at: at(8 * DAY) }),
      makeScan({ scan_id: 'running', state: 'running' }),
      makeScan({ scan_id: 'failed', state: 'failed' }),
      makeScan({ scan_id: 'a', finished_at: at(3 * DAY) }),
      makeScan({ scan_id: 'b', finished_at: at(1 * DAY) }),
      makeScan({ scan_id: 'c', finished_at: at(2 * DAY) }),
      makeScan({ scan_id: 'd', finished_at: at(4 * DAY) }),
    ];
    const picked = pickScanCards(scans, []);
    expect(picked.map((s) => s.scan_id)).toEqual(['b', 'c', 'a']);
    expect(picked).toHaveLength(SCAN_CARD_MAX);
    expect(pickScanCards(scans, ['b']).map((s) => s.scan_id)).toEqual(['c', 'a', 'd']);
  });
});
