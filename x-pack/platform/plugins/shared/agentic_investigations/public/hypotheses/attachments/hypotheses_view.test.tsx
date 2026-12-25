/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { InvestigationHypotheses } from '../../../common/hypotheses/hypotheses';
import type { InvestigationAttachmentVariant } from '../../investigation_attachments';
import { HypothesesView } from './hypotheses_view';

jest.mock('../../evidence/evidence_chart', () => ({
  EvidenceChart: ({ chart }: { chart: { title: string } }) => (
    <div data-test-subj="mockEvidenceChart">{chart.title}</div>
  ),
}));

const document: InvestigationHypotheses = {
  id: 'doc-1',
  spaceId: 'default',
  conversationId: 'conv-1',
  createdAt: '2026-07-28T14:00:00.000Z',
  hypotheses: [
    {
      candidate: 'The 14:00 deploy introduced a slow query',
      confidence: 0.82,
      status: 'confirmed',
      reason: 'Latency rose **with** the deploy.',
      evidence: [
        {
          description: 'p99 doubled',
          chart: {
            type: 'line',
            title: 'p99 latency',
            x_axis: { type: 'time' },
            y_axis: {},
            series: [{ name: 'checkout', points: [{ x: '2026-07-28T14:00:00Z', y: 1 }] }],
          },
        },
      ],
    },
    { candidate: 'Network saturation', confidence: 0.1, status: 'dismissed' },
    { candidate: 'Cache eviction storm', confidence: 0.35, status: 'investigating' },
  ],
};

const renderView = (
  data: InvestigationHypotheses,
  variant: InvestigationAttachmentVariant = 'details'
) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <HypothesesView document={data} variant={variant} />
      </I18nProvider>
    </EuiProvider>
  );

const toggles = () => screen.getAllByTestId('investigationHypothesisToggle');

describe('HypothesesView', () => {
  it('renders one collapsed row per hypothesis, in order, with its status icon and verdict', () => {
    renderView(document);

    const items = screen.getAllByTestId('investigationHypothesis');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Hypothesis: The 14:00 deploy introduced a slow query');
    expect(items[1]).toHaveTextContent('Hypothesis: Network saturation');
    expect(items[2]).toHaveTextContent('Hypothesis: Cache eviction storm');
    expect(
      within(items[0]).getByTestId('investigationHypothesisStatus-confirmed')
    ).toBeInTheDocument();
    expect(
      within(items[1]).getByTestId('investigationHypothesisStatus-dismissed')
    ).toBeInTheDocument();
    expect(
      within(items[2]).getByTestId('investigationHypothesisStatus-investigating')
    ).toHaveAttribute('aria-label', 'Investigating');
    expect(
      screen.getAllByTestId('investigationHypothesisConfidence').map((n) => n.textContent)
    ).toEqual(['82% likely the cause', '10% likely the cause', '35% likely the cause']);
    toggles().forEach((toggle) => expect(toggle).toHaveAttribute('aria-expanded', 'false'));
  });

  it('expands a hypothesis to its reason and evidence', () => {
    renderView(document);

    fireEvent.click(toggles()[0]);

    expect(toggles()[0]).toHaveAttribute('aria-expanded', 'true');
    expect(toggles()[1]).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('with').tagName).toBe('STRONG');
    expect(screen.getByTestId('mockEvidenceChart')).toHaveTextContent('p99 latency');
    expect(screen.getByText('p99 doubled')).toBeInTheDocument();

    fireEvent.click(toggles()[0]);

    expect(toggles()[0]).toHaveAttribute('aria-expanded', 'false');
  });

  it('labels an older reason-only hypothesis too, with its charts under the data', () => {
    renderView(document);

    fireEvent.click(toggles()[0]);

    const [first] = screen.getAllByTestId('investigationHypothesis');
    expect(within(first).getByTestId('investigationHypothesisReason')).toHaveTextContent(
      'WhyLatency rose with the deploy.'
    );
    expect(
      within(within(first).getByTestId('investigationHypothesisData')).getByTestId(
        'mockEvidenceChart'
      )
    ).toBeInTheDocument();
  });

  it('says when a hypothesis has no reasoning yet', () => {
    renderView(document);

    fireEvent.click(toggles()[1]);

    expect(screen.getAllByTestId('investigationHypothesisReason')[1]).toHaveTextContent(
      'No reasoning recorded yet.'
    );
  });

  it('collapses the inline render too and leaves evidence out of it', () => {
    renderView(document, 'inline');

    expect(screen.getAllByTestId('investigationHypothesis')).toHaveLength(3);
    toggles().forEach((toggle) => expect(toggle).toHaveAttribute('aria-expanded', 'false'));

    fireEvent.click(toggles()[0]);

    expect(toggles()[0]).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('with').tagName).toBe('STRONG');
    expect(screen.queryByTestId('mockEvidenceChart')).not.toBeInTheDocument();
  });

  describe('a structured hypothesis', () => {
    const structured: InvestigationHypotheses = {
      ...document,
      hypotheses: [
        {
          ...document.hypotheses[0],
          reason: 'Latency rose with the deploy.',
          checks: [
            {
              expected: 'Latency rises when the deploy lands',
              found: 'p99 went from `200ms` to 900ms.',
              outcome: 'supports',
            },
            {
              expected: 'Other services stay fast',
              found: 'They did not.',
              outcome: 'contradicts',
            },
            {
              expected: 'Slow query logs name the new query',
              found: 'No slow query logs in the window.',
              outcome: 'inconclusive',
            },
            {
              expected: 'Latency recovers on rollback',
              found: 'No rollback yet.',
              outcome: 'not_tested',
            },
          ],
          unknowns: ['Which query regressed is not visible.', '  '],
        },
      ],
    };

    it('reads as labelled sections in order: why, the data, how it was tested, blind spots', () => {
      renderView(structured);

      fireEvent.click(toggles()[0]);

      const sections = screen
        .getAllByRole('heading', { level: 4 })
        .map((heading) => heading.textContent);
      expect(sections).toEqual(['Why', 'What the data shows', 'How it was tested', 'Blind spots']);
      expect(screen.getByTestId('investigationHypothesisReason')).toHaveTextContent(
        'Latency rose with the deploy.'
      );
      const data = screen.getByTestId('investigationHypothesisData');
      expect(within(data).getByTestId('mockEvidenceChart')).toHaveTextContent('p99 latency');
      expect(data).toHaveTextContent('p99 doubled');
    });

    it('lists each check as what was expected, then what was found, with its outcome', () => {
      renderView(structured);

      fireEvent.click(toggles()[0]);

      const supports = screen.getByTestId('investigationHypothesisCheck-supports');
      expect(supports).toHaveTextContent('Latency rises when the deploy landsp99 went from 200ms');
      expect(within(supports).getByText('200ms').tagName).toBe('CODE');
      expect(within(supports).getByText('Supports the hypothesis')).toBeInTheDocument();
      expect(
        within(screen.getByTestId('investigationHypothesisCheck-contradicts')).getByText(
          'Contradicts the hypothesis'
        )
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId('investigationHypothesisCheck-inconclusive')).getByText(
          'Inconclusive'
        )
      ).toBeInTheDocument();
      expect(screen.getByTestId('investigationHypothesisCheck-not_tested')).toHaveTextContent(
        'Latency recovers on rollbackNo rollback yet.'
      );
      const blindSpots = screen.getAllByTestId('investigationHypothesisBlindSpot');
      expect(blindSpots).toHaveLength(1);
      expect(blindSpots[0]).toHaveTextContent('Which query regressed is not visible.');
    });

    it('leaves out the sections it has nothing for, and the charts inline', () => {
      renderView(
        {
          ...structured,
          hypotheses: [{ ...structured.hypotheses[0], checks: undefined, unknowns: undefined }],
        },
        'inline'
      );

      fireEvent.click(toggles()[0]);

      expect(screen.getByTestId('investigationHypothesisReason')).toBeInTheDocument();
      expect(screen.queryByTestId('investigationHypothesisData')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investigationHypothesisChecks')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investigationHypothesisBlindSpots')).not.toBeInTheDocument();
    });
  });

  it('shows an empty state without hypotheses', () => {
    renderView({ ...document, hypotheses: [] });

    expect(screen.getByTestId('investigationHypothesesEmpty')).toBeInTheDocument();
  });
});
