/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { EvaluationExperimentSummary, EvaluatorStats } from '@kbn/evals-common';
import type { CiRunResultLink } from '../../../common/ci_runs/ci_runs';
import { useEvaluationExperiment } from '../../hooks/use_evals_api';
import { useAppLink } from '../../hooks/use_app_link';
import { runDetailStrings } from './translations';

const MAX_SCORES = 4;

/**
 * Experiments of one build that belong to a suite × model cell: by the execution id the step
 * recorded, falling back to the task model for steps that didn't record one.
 */
export const findCellExperiments = (
  experiments: EvaluationExperimentSummary[],
  {
    suiteId,
    connectorId,
    executionId,
  }: { suiteId: string; connectorId: string; executionId?: string }
): EvaluationExperimentSummary[] =>
  experiments.filter(({ suite_id: experimentSuiteId, task_model: taskModel, execution_id: id }) =>
    executionId
      ? id === executionId
      : experimentSuiteId === suiteId && taskModel?.id === connectorId
  );

/** Mean score per evaluator across datasets, weighted by how many scores each dataset has. */
export const meanScoresByEvaluator = (
  stats: EvaluatorStats[]
): Array<{ evaluator: string; mean: number; count: number }> => {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const {
    evaluator_name: evaluator,
    stats: { mean, count },
  } of stats) {
    const total = totals.get(evaluator) ?? { sum: 0, count: 0 };
    totals.set(evaluator, { sum: total.sum + mean * count, count: total.count + count });
  }
  return Array.from(totals.entries())
    .filter(([, { count }]) => count > 0)
    .map(([evaluator, { sum, count }]) => ({ evaluator, mean: sum / count, count }))
    .sort((a, b) => a.evaluator.localeCompare(b.evaluator));
};

const ExperimentScores: React.FC<{ experiment: EvaluationExperimentSummary }> = ({
  experiment,
}) => {
  const { data, isLoading } = useEvaluationExperiment(
    experiment.experiment_id,
    experiment.execution_id
  );
  const scores = useMemo(() => meanScoresByEvaluator(data?.stats ?? []), [data]);

  if (isLoading) {
    return <EuiLoadingSpinner size="s" />;
  }

  return (
    <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
      {scores.slice(0, MAX_SCORES).map(({ evaluator, mean, count }) => (
        <EuiFlexItem grow={false} key={evaluator}>
          <EuiToolTip content={`${evaluator}: mean ${mean.toFixed(3)} over ${count} scores`}>
            <EuiBadge color="hollow" tabIndex={0}>
              {evaluator} {mean.toFixed(2)}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

/**
 * Results of one suite × model cell. Experiments in this Kibana show with their mean scores;
 * otherwise the links the step posted open the Kibana that received the scores.
 */
export const ModelResults: React.FC<{
  experiments: EvaluationExperimentSummary[];
  links: CiRunResultLink[];
  isFinished: boolean;
}> = ({ experiments, links, isFinished }) => {
  const getAppLink = useAppLink();

  if (experiments.length === 0 && links.length > 0) {
    return (
      <EuiFlexGroup gutterSize="s" wrap responsive={false}>
        {links.map(({ url }) => (
          <EuiFlexItem grow={false} key={url}>
            <EuiLink
              href={url}
              target="_blank"
              external
              data-test-subj="evalsOnDemandRunResultLink"
            >
              {runDetailStrings.viewResults}
            </EuiLink>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    );
  }

  if (experiments.length === 0) {
    return (
      <EuiText size="xs" color="subdued">
        {isFinished ? runDetailStrings.resultsNone : runDetailStrings.resultsWaiting}
      </EuiText>
    );
  }

  return (
    <EuiFlexGroup direction="column" gutterSize="xs">
      {experiments.map((experiment) => {
        const executionId = experiment.execution_id ?? experiment.experiment_id;
        return (
          <EuiFlexItem grow={false} key={executionId}>
            <EuiLink
              {...getAppLink(
                `/experiments/${encodeURIComponent(experiment.experiment_id)}`,
                `?execution_id=${encodeURIComponent(executionId)}`
              )}
              data-test-subj="evalsOnDemandRunExperimentLink"
            >
              {runDetailStrings.getExperimentsLink(experiment.experiment_count ?? 1)}
            </EuiLink>
            <ExperimentScores experiment={experiment} />
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};
