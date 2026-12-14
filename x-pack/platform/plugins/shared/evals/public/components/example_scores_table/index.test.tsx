/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type {
  EvaluationExperimentDatasetExample,
  GetEvaluationExperimentExampleDetailsResponse,
} from '@kbn/evals-common';
import { useExampleTranscript, useExperimentExampleDetails } from '../../hooks/use_evals_api';
import { ExampleScoresTable, getVerdictBadgeColor } from '.';

jest.mock('../../hooks/use_evals_api');

const mockUseExperimentExampleDetails = jest.mocked(useExperimentExampleDetails);
const mockUseExampleTranscript = jest.mocked(useExampleTranscript);

const buildScore = ({
  timestamp = '2026-03-02T12:00:00.000Z',
  traceId,
  evaluatorName = 'Criteria',
  evaluatorScore = 0.9,
  evaluatorLabel,
  evaluatorExplanation,
  evaluatorMetadata,
  evaluatorTraceId,
  evaluatorModelId = 'evaluator-model-1',
  evaluatorVersion,
  repetitionIndex = 0,
}: {
  timestamp?: string;
  traceId?: string | null;
  evaluatorName?: string;
  evaluatorScore?: number | null;
  evaluatorLabel?: string | null;
  evaluatorExplanation?: string | null;
  evaluatorMetadata?: Record<string, unknown> | null;
  evaluatorTraceId?: string | null;
  evaluatorModelId?: string;
  evaluatorVersion?: string;
  repetitionIndex?: number;
} = {}): EvaluationExperimentDatasetExample['scores'][number] => ({
  '@timestamp': timestamp,
  experiment_id: 'experiment-1',
  example: {
    id: 'example-1',
    index: 0,
    dataset: {
      id: 'dataset-1',
      name: 'Dataset 1',
    },
  },
  task: {
    trace_id: traceId,
    repetition_index: repetitionIndex,
    model: { id: 'task-model-1' },
  },
  evaluator: {
    name: evaluatorName,
    score: evaluatorScore,
    label: evaluatorLabel,
    explanation: evaluatorExplanation,
    metadata: evaluatorMetadata,
    trace_id: evaluatorTraceId,
    version: evaluatorVersion,
    model: evaluatorModelId ? { id: evaluatorModelId } : undefined,
  },
  metadata: {
    total_repetitions: 2,
  },
});

const buildExample = (
  exampleId: string,
  scores: EvaluationExperimentDatasetExample['scores'] = [buildScore()],
  exampleIndex = 0,
  previews?: EvaluationExperimentDatasetExample['previews']
): EvaluationExperimentDatasetExample => ({
  example_id: exampleId,
  example_index: exampleIndex,
  scores,
  previews,
});

const buildDetails = (repetitionIndex: number): GetEvaluationExperimentExampleDetailsResponse => ({
  example: {
    input: { prompt: `input-r${repetitionIndex + 1}` },
  },
  task: {
    output: { completion: `output-r${repetitionIndex + 1}` },
  },
});

const defaultProps = {
  experimentId: 'experiment-1',
  datasetId: 'dataset-1',
  executionId: 'execution-1',
  onTraceClick: jest.fn(),
};

const renderTable = (
  examples: EvaluationExperimentDatasetExample[],
  props: Partial<React.ComponentProps<typeof ExampleScoresTable>> = {}
) => render(<ExampleScoresTable {...defaultProps} examples={examples} {...props} />);

describe('ExampleScoresTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseExperimentExampleDetails.mockImplementation(
      (_experimentId, _datasetId, _exampleId, repetitionIndex, _executionId, options) =>
        ({
          data: options?.enabled ? buildDetails(repetitionIndex) : undefined,
          isLoading: false,
          error: null,
        }) as ReturnType<typeof useExperimentExampleDetails>
    );
    mockUseExampleTranscript.mockReturnValue({
      data: { turn_scores: [] },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useExampleTranscript>);
  });

  it('renders every example without an example paginator', () => {
    const examples = Array.from({ length: 26 }, (_, index) =>
      buildExample(`example-${index + 1}`, [buildScore()], index)
    );

    const { container } = renderTable(examples);

    expect(container.querySelectorAll('[id^="evalsExampleRow-"]')).toHaveLength(26);
    expect(
      screen.queryByRole('navigation', { name: 'Example result pages' })
    ).not.toBeInTheDocument();
  });

  it('shows bounded previews and eager evaluator details, then loads full repetition content on request', () => {
    const truncatedInputPreview = `"${'x'.repeat(2047)}`;
    const example = buildExample(
      'example-1',
      [
        buildScore({
          traceId: 'task-trace-0',
          evaluatorTraceId: 'evaluator-trace-0',
          evaluatorExplanation: 'explanation-r1',
          evaluatorMetadata: { reason: 'reason-r1' },
          repetitionIndex: 0,
        }),
        buildScore({
          timestamp: '2026-03-02T12:00:01.000Z',
          traceId: 'task-trace-1',
          evaluatorTraceId: 'evaluator-trace-1',
          evaluatorScore: 0.2,
          evaluatorExplanation: 'explanation-r2',
          evaluatorMetadata: { reason: 'reason-r2' },
          repetitionIndex: 1,
        }),
      ],
      0,
      [
        {
          repetition_index: 0,
          input: { content: truncatedInputPreview, truncated: true },
          output: { content: '{"completion":"preview-output"}', truncated: false },
        },
        {
          repetition_index: 1,
          input: { content: '{"prompt":"preview-input-r2"}', truncated: false },
          output: { content: '{"completion":"preview-output-r2"}', truncated: false },
        },
      ]
    );

    renderTable([example]);

    expect(screen.queryByText(/input-r1/)).not.toBeInTheDocument();
    expect(screen.queryByText(/output-r1/)).not.toBeInTheDocument();
    expect(screen.getByText(truncatedInputPreview)).toBeInTheDocument();
    expect(screen.getByText('{"completion":"preview-output"}')).toBeInTheDocument();
    expect(screen.queryByText(/Preview truncated/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View full input' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(
      mockUseExperimentExampleDetails.mock.calls.every(([, , , , , options]) => !options?.enabled)
    ).toBe(true);

    const evaluatorAccordion = screen.getByLabelText('Toggle details for evaluator Criteria');
    fireEvent.click(evaluatorAccordion.querySelector('.euiAccordion__button') as HTMLButtonElement);
    expect(screen.getByText('explanation-r1')).toBeInTheDocument();
    expect(screen.getByText(/"reason": "reason-r1"/)).toBeInTheDocument();
    expect(
      mockUseExperimentExampleDetails.mock.calls.every(([, , , , , options]) => !options?.enabled)
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'View full input' }));
    expect(screen.getByText(/"prompt": "input-r1"/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide full input' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByText('{"completion":"preview-output"}')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide full input' }));
    expect(screen.queryByText(/"prompt": "input-r1"/)).not.toBeInTheDocument();
    expect(screen.getByText(truncatedInputPreview)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View full input' }));
    expect(screen.getByText(/"prompt": "input-r1"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View full output' }));
    expect(screen.getByText(/"completion": "output-r1"/)).toBeInTheDocument();

    const repetitionPagination = screen.getByRole('navigation', {
      name: 'Select repetition for example example-1',
    });
    fireEvent.click(within(repetitionPagination).getByRole('button', { name: 'Next page' }));

    expect(screen.getByText('{"prompt":"preview-input-r2"}')).toBeInTheDocument();
    expect(screen.getByText('{"completion":"preview-output-r2"}')).toBeInTheDocument();
    expect(screen.queryByText(truncatedInputPreview)).not.toBeInTheDocument();
    expect(screen.queryByText('{"completion":"preview-output"}')).not.toBeInTheDocument();
    expect(screen.queryByText(/"prompt": "input-r2"/)).not.toBeInTheDocument();
    expect(screen.queryByText(/"completion": "output-r2"/)).not.toBeInTheDocument();
    expect(screen.getByText('explanation-r2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View full output' }));
    expect(screen.getByText(/"completion": "output-r2"/)).toBeInTheDocument();
    expect(mockUseExperimentExampleDetails).toHaveBeenCalledWith(
      'experiment-1',
      'dataset-1',
      'example-1',
      1,
      'execution-1',
      { enabled: true }
    );

    fireEvent.click(screen.getByRole('button', { name: 'View full input' }));
    expect(screen.getByText(/"prompt": "input-r2"/)).toBeInTheDocument();
  });

  it('keeps task and evaluator trace actions available from score documents', () => {
    const onTraceClick = jest.fn();
    renderTable(
      [
        buildExample('example-with-traces', [
          buildScore({
            traceId: 'task-trace-summary',
            evaluatorTraceId: 'evaluator-trace-summary',
          }),
        ]),
      ],
      { onTraceClick }
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open trace task-trace-summary' }));
    expect(onTraceClick).toHaveBeenCalledWith('task-trace-summary', 'example-with-traces');

    const evaluatorAccordion = screen.getByLabelText('Toggle details for evaluator Criteria');
    fireEvent.click(evaluatorAccordion.querySelector('.euiAccordion__button') as HTMLButtonElement);
    fireEvent.click(screen.getByRole('button', { name: 'View trace for evaluator Criteria' }));
    expect(onTraceClick).toHaveBeenCalledWith('evaluator-trace-summary', 'example-with-traces');
    expect(
      mockUseExperimentExampleDetails.mock.calls.every(([, , , , , options]) => !options?.enabled)
    ).toBe(true);
  });

  it('shows score labels, verdicts, and judge attribution from score documents', () => {
    renderTable([
      buildExample('example-mixed-judges', [
        buildScore({
          evaluatorName: 'correctness.factuality',
          evaluatorScore: 0.71,
          evaluatorLabel: 'PARTIAL',
          evaluatorModelId: 'openai-gpt-5.6-luna',
        }),
        buildScore({
          evaluatorName: 'correctness.relevance',
          evaluatorScore: 0.5,
          evaluatorModelId: 'openai-gpt-5.6-luna',
        }),
        buildScore({
          evaluatorName: 'groundedness',
          evaluatorScore: 1,
          evaluatorModelId: 'google-gemini-3.5-flash',
        }),
      ]),
    ]);

    expect(screen.getByText('correctness')).toBeInTheDocument();
    expect(screen.getByText('factuality:')).toBeInTheDocument();
    expect(screen.getByText('0.71')).toBeInTheDocument();
    expect(screen.getByText('PARTIAL')).toBeInTheDocument();
    expect(screen.getByText('judged by openai-gpt-5.6-luna')).toBeInTheDocument();
    expect(screen.getByText('judged by google-gemini-3.5-flash')).toBeInTheDocument();
  });

  describe('evaluator version', () => {
    const buildVersionedScores = (versions: [string?, string?, string?]) => [
      buildScore({ evaluatorName: 'correctness.factuality', evaluatorVersion: versions[0] }),
      buildScore({ evaluatorName: 'correctness.relevance', evaluatorVersion: versions[1] }),
      buildScore({ evaluatorName: 'groundedness', evaluatorVersion: versions[2] }),
    ];

    it('names the definition once per evaluator, not once per sub-score', () => {
      renderTable([buildExample('example-1', buildVersionedScores(['1.2.0', '1.2.0', '2.0.0']))]);

      // `correctness` produced two sub-scores from one definition, so it is labelled once.
      expect(screen.getAllByText('v1.2.0')).toHaveLength(1);
      expect(screen.getAllByText('v2.0.0')).toHaveLength(1);
    });

    it('falls back to per-score labels when an edit landed mid-run', () => {
      renderTable([buildExample('example-1', buildVersionedScores(['1.2.0', '1.3.0', '2.0.0']))]);

      expect(screen.getByText('v1.2.0')).toBeInTheDocument();
      expect(screen.getByText('v1.3.0')).toBeInTheDocument();
    });

    it('does not attribute an unversioned score to a sibling version', () => {
      renderTable([buildExample('example-1', buildVersionedScores([undefined, '1.3.0', '2.0.0']))]);

      // The group is mixed, so the version that is present cannot stand for the whole group.
      expect(screen.getByText('v1.3.0')).toBeInTheDocument();
      expect(screen.queryByText('v1.2.0')).not.toBeInTheDocument();
    });

    it('says nothing for scores written before the version was recorded', () => {
      renderTable([buildExample('example-1', buildVersionedScores([]))]);

      expect(screen.queryByText(/^v\d/)).not.toBeInTheDocument();
    });
  });

  it('shows lazy-detail errors without hiding summary scores', () => {
    mockUseExperimentExampleDetails.mockImplementation(
      (_experimentId, _datasetId, _exampleId, _repetitionIndex, _executionId, options) =>
        ({
          data: undefined,
          isLoading: false,
          error: options?.enabled ? new Error('detail unavailable') : null,
        }) as ReturnType<typeof useExperimentExampleDetails>
    );
    renderTable([buildExample('example-error')]);

    fireEvent.click(screen.getByRole('button', { name: 'View full input' }));

    expect(
      screen.getByText(/Failed to load details: Error: detail unavailable/)
    ).toBeInTheDocument();
    expect(screen.getByText('Criteria:')).toBeInTheDocument();
    expect(screen.getByText('0.90')).toBeInTheDocument();
  });

  it('shows a loading state while requested details are pending', () => {
    mockUseExperimentExampleDetails.mockImplementation(
      (_experimentId, _datasetId, _exampleId, _repetitionIndex, _executionId, options) =>
        ({
          data: undefined,
          isLoading: Boolean(options?.enabled),
          error: null,
        }) as ReturnType<typeof useExperimentExampleDetails>
    );
    const { container } = renderTable([buildExample('example-loading')]);

    fireEvent.click(screen.getByRole('button', { name: 'View full output' }));

    expect(
      container.querySelector('[data-test-subj="evalsExampleDetailsLoading"]')
    ).toBeInTheDocument();
  });

  describe('getVerdictBadgeColor', () => {
    it('colors scored verdicts by score and label-only verdicts by keyword', () => {
      expect(getVerdictBadgeColor('correctness-analysis', 0)).toEqual('danger');
      expect(getVerdictBadgeColor('accurate', 0.6)).toEqual('warning');
      expect(getVerdictBadgeColor('correct', null)).toEqual('success');
      expect(getVerdictBadgeColor('not-grounded', null)).toEqual('danger');
      expect(getVerdictBadgeColor('partial-match', null)).toEqual('warning');
      expect(getVerdictBadgeColor('something-bespoke', null)).toEqual('hollow');
    });

    it('leaves measurements uncolored and neutral sentinels gray', () => {
      expect(getVerdictBadgeColor('tokens', 40118)).toEqual('hollow');
      expect(getVerdictBadgeColor('drift', -3)).toEqual('hollow');
      expect(getVerdictBadgeColor('unavailable', 0)).toEqual('default');
      expect(getVerdictBadgeColor('N/A', 0)).toEqual('default');
      expect(getVerdictBadgeColor('fixture-error', null)).toEqual('default');
    });
  });
  describe('multi-turn examples', () => {
    const transcript = {
      conversations: [
        {
          id: 'default',
          turns: [
            {
              id: 't1',
              index: 0,
              conversation_id: 'default',
              message: 'What is Elasticsearch?',
              reply: 'A search engine.',
              trace_ids: ['trace-t1'],
              status: 'completed' as const,
              steps: [{ type: 'tool_call', tool_id: 'search' }],
            },
            {
              id: 't2',
              index: 1,
              conversation_id: 'default',
              message: 'Who makes it?',
              trace_ids: [],
              status: 'failed' as const,
            },
          ],
        },
      ],
      failure: { phase: 'agent_call' as const, message: 'HTTP 502', turn_id: 't2' },
    };

    const renderMultiTurn = (onTraceClick = jest.fn()) => {
      mockUseExampleTranscript.mockReturnValue({
        data: {
          transcript,
          turn_scores: [
            {
              conversation_key: 'default',
              turn_id: 't1',
              turn_index: 0,
              evaluator: { name: 'groundedness (per turn)', score: 0.5, explanation: 'Half.' },
            },
          ],
        },
        isLoading: false,
        error: null,
      } as unknown as ReturnType<typeof useExampleTranscript>);
      render(
        <ExampleScoresTable
          experimentId="experiment-1"
          datasetId="dataset-1"
          examples={[
            {
              example_id: 'example-1',
              example_index: 0,
              scores: [
                buildScore({
                  evaluatorName: 'groundedness (per turn)',
                  evaluatorScore: 0.5,
                  evaluatorMetadata: {
                    scope: { scope: 'turn', combine: 'mean' },
                    turns: [
                      { turn_id: 't1', score: 0.5 },
                      { turn_id: 't2', score: null },
                    ],
                  },
                }),
              ],
            } as unknown as EvaluationExperimentDatasetExample,
          ]}
          onTraceClick={onTraceClick}
        />
      );
      return { onTraceClick };
    };

    it('offers the transcript in place of the output', () => {
      renderMultiTurn();

      expect(screen.getByText('2 turns in 1 conversation')).toBeInTheDocument();
      expect(screen.getByText('Failed calling the agent')).toBeInTheDocument();
      expect(mockUseExampleTranscript).toHaveBeenCalledWith(
        'experiment-1',
        'dataset-1',
        'example-1',
        0,
        undefined,
        { enabled: true }
      );
    });

    it('shows each turn with its reply, steps, scores and failure', () => {
      const { onTraceClick } = renderMultiTurn();

      fireEvent.click(screen.getByTestId('evalsViewTranscriptButton'));

      const view = screen.getByTestId('evalsTranscriptView');
      expect(within(view).getByTestId('evalsTranscriptFailure')).toHaveTextContent('HTTP 502');
      const firstTurn = within(view).getByTestId('evalsTranscriptTurn-t1');
      expect(firstTurn).toHaveTextContent('What is Elasticsearch?');
      expect(firstTurn).toHaveTextContent('A search engine.');
      expect(firstTurn).toHaveTextContent('1 step');
      expect(firstTurn).toHaveTextContent('groundedness (per turn): 0.50');
      expect(within(view).getByTestId('evalsTranscriptTurn-t2')).toHaveTextContent('Failed');

      fireEvent.click(within(firstTurn).getByLabelText('View trace trace-t1'));
      expect(onTraceClick).toHaveBeenCalledWith('trace-t1', 'example-1');
    });

    it('drills down from a combined score to its turn scores', () => {
      renderMultiTurn();

      fireEvent.click(screen.getByText('groundedness (per turn):'));

      const table = screen.getByTestId('evalsTurnScoresTable');
      expect(within(table).getByText('t1')).toBeInTheDocument();
      expect(within(table).getByText('0.50')).toBeInTheDocument();
      expect(within(table).getByText('t2')).toBeInTheDocument();
    });

    it('does not look for a transcript when the output has a preview', () => {
      mockUseExampleTranscript.mockClear();
      render(
        <ExampleScoresTable
          experimentId="experiment-1"
          datasetId="dataset-1"
          examples={[
            {
              example_id: 'example-1',
              example_index: 0,
              previews: [
                {
                  repetition_index: 0,
                  output: { content: '{"answer":"x"}', truncated: false },
                },
              ],
              scores: [buildScore({})],
            } as unknown as EvaluationExperimentDatasetExample,
          ]}
          onTraceClick={jest.fn()}
        />
      );

      expect(mockUseExampleTranscript).toHaveBeenCalledWith(
        'experiment-1',
        'dataset-1',
        'example-1',
        0,
        undefined,
        { enabled: false }
      );
      expect(screen.queryByTestId('evalsViewTranscriptButton')).not.toBeInTheDocument();
    });
  });
});
