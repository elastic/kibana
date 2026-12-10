/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationReport } from './investigation_types';
import {
  composeAnswerText,
  composeDecisionTreesText,
  composeEvidenceText,
  composeTrajectoryText,
  extractReferenceAnswer,
} from './judge_inputs';

describe('composeDecisionTreesText', () => {
  it('returns an empty string when no tree was accessed', () => {
    expect(composeDecisionTreesText(undefined)).toBe('');
    expect(composeDecisionTreesText([])).toBe('');
  });

  it('renders each accessed tree under its id, with a placeholder for missing content', () => {
    const text = composeDecisionTreesText([
      { tree_id: 'symptom:kafka-consumer-lag', content: '1. Check consumer group lag.' },
      { tree_id: 'symptom:high-cpu', content: '' },
    ]);
    expect(text).toContain('### symptom:kafka-consumer-lag\n1. Check consumer group lag.');
    expect(text).toContain('### symptom:high-cpu\n(opened, no readable content captured)');
  });
});

describe('extractReferenceAnswer', () => {
  it('reads reference_answer first, then falls back through deductive keys', () => {
    expect(extractReferenceAnswer({ reference_answer: 'primary' })).toBe('primary');
    expect(extractReferenceAnswer({ answer: 'fallback' })).toBe('fallback');
    expect(extractReferenceAnswer({ ground_truth: '  gt  ' })).toBe('gt');
    expect(extractReferenceAnswer({ response: 'resp' })).toBe('resp');
  });

  it('returns undefined when absent, blank, or non-string', () => {
    expect(extractReferenceAnswer(undefined)).toBeUndefined();
    expect(extractReferenceAnswer({})).toBeUndefined();
    expect(extractReferenceAnswer({ reference_answer: '   ' })).toBeUndefined();
    expect(extractReferenceAnswer({ reference_answer: 42 })).toBeUndefined();
  });
});

describe('composeAnswerText', () => {
  const report: InvestigationReport = {
    summary: 'Kafka lag grew.',
    conclusion: 'Index throttling caused consumer lag.',
    severity: 'high',
    hypotheses: [
      { candidate: 'throttling', confidence: 0.9, status: 'confirmed', reason: 'latency spiked' },
      { candidate: 'network', confidence: 0.2, status: 'dismissed' },
    ],
  };

  it('leads with the conclusion and includes confidence-sorted hypotheses', () => {
    const text = composeAnswerText(report);
    expect(text).toContain('Conclusion: Index throttling caused consumer lag.');
    expect(text).toContain('Summary: Kafka lag grew.');
    expect(text.indexOf('throttling')).toBeLessThan(text.indexOf('network'));
    expect(text).toContain('90% confidence');
  });

  it('returns an empty string for a missing report', () => {
    expect(composeAnswerText(undefined)).toBe('');
  });
});

describe('composeEvidenceText', () => {
  it('renders hypothesis evidence, impact, and proposed actions, tagged with their hypothesis', () => {
    const report = {
      hypotheses: [
        {
          candidate: 'throttling',
          confidence: 0.9,
          status: 'confirmed',
          evidence: [
            {
              description: 'ES rejected bulk writes: `FROM logs-*`',
              chart: { title: 'Rejected writes' },
            },
          ],
        },
        {
          candidate: 'network',
          confidence: 0.1,
          status: 'rejected',
          evidence: [{ description: 'packet loss briefly spiked' }],
        },
      ],
      impact: { summary: 'Indexing stalled', entities: [], created_at: '2026-01-01' },
      proposals: [{ title: 'Raise write queue size', comment: 'More room', status: 'pending' }],
    } as unknown as InvestigationReport;
    const text = composeEvidenceText(report);
    expect(text).toContain('[confirmed] throttling: ES rejected bulk writes: `FROM logs-*`');
    expect(text).toContain('[chart: Rejected writes]');
    expect(text).toContain('[rejected] network: packet loss briefly spiked');
    expect(text).toContain('impact: Indexing stalled');
    expect(text).toContain('proposed action: Raise write queue size');
  });
});

describe('composeTrajectoryText', () => {
  it('returns an empty string when there is no trajectory', () => {
    expect(composeTrajectoryText(undefined)).toBe('');
    expect(composeTrajectoryText([])).toBe('');
  });

  it('numbers each step with its tool id, params and result, in order', () => {
    const text = composeTrajectoryText([
      {
        tool_id: 'nightshift_sandbox_view_file',
        params: { file_path: 'decision-trees/decision_tree_high-cpu.md' },
        result: '## Symptom: high CPU',
      },
      {
        tool_id: 'nightshift_sandbox_bash',
        params: { command: 'esql ...' },
        result: 'exit_code: 0',
      },
    ]);
    expect(text.indexOf('1. nightshift_sandbox_view_file')).toBeLessThan(
      text.indexOf('2. nightshift_sandbox_bash')
    );
    expect(text).toContain('decision_tree_high-cpu.md');
    expect(text).toContain('## Symptom: high CPU');
    expect(text).toContain('exit_code: 0');
  });
});
