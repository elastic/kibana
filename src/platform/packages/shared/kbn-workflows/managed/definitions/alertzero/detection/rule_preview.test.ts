/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { ALERTZERO_RULE_PREVIEW_WORKFLOW } from '.';
import { createWorkflowLiquidEngine } from '../../../../common/utils';

interface YamlStep {
  name: string;
  with?: Record<string, unknown>;
}

const { steps } = parse(ALERTZERO_RULE_PREVIEW_WORKFLOW.yaml) as { steps: YamlStep[] };

const renderField = (
  collectStep: string,
  previewStep: string,
  field: string,
  logs: unknown[]
): string => {
  const { with: params } = steps.find(({ name }) => name === collectStep) ?? {};
  return createWorkflowLiquidEngine().parseAndRenderSync(String(params?.[field]), {
    steps: { [previewStep]: { output: { logs } } },
  });
};

const renderErrorText = (collectStep: string, previewStep: string, logs: unknown[]): string =>
  renderField(collectStep, previewStep, 'error_text', logs);

describe('rule preview workflow', () => {
  // Every simulated run reports the same failure again, so each distinct error is
  // listed once, in the order it first appears. Only the no-matching-indices warning
  // counts as an error.
  it.each([
    ['collect_errors', 'preview_rule'],
    ['collect_proposed_errors', 'preview_proposed'],
  ])('%s lists each distinct error once', (collectStep, previewStep) => {
    const logs = [
      {
        errors: ['first failure', 'first failure'],
        warnings: ['Unable to find matching indices', 'noise'],
      },
      {
        errors: ['second failure', 'first failure'],
        warnings: ['Unable to find matching indices'],
      },
    ];

    expect(renderErrorText(collectStep, previewStep, logs)).toBe(
      'first failure; Unable to find matching indices; second failure; '
    );
    expect(renderErrorText(collectStep, previewStep, [{ warnings: ['noise'] }])).toBe('');
  });

  // A skipped cluster or unsearched shards leave the reachable data counted, so the
  // count is a floor: flagged as partial data, never as an error.
  it.each([
    ['collect_errors', 'preview_rule'],
    ['collect_proposed_errors', 'preview_proposed'],
  ])('%s reports skipped data as partial, not an error', (collectStep, previewStep) => {
    const skipped = [
      {
        warnings: [
          'Cluster "remote_lab" is "skipped" and its data is missing from this rule run (indices: "logs-*").',
        ],
      },
    ];
    const shards = [
      { warnings: ['The ES|QL event query was only executed on the available shards.'] },
    ];

    expect(renderField(collectStep, previewStep, 'partial_data', skipped)).toBe('true');
    expect(renderField(collectStep, previewStep, 'skipped_clusters', skipped)).toBe('remote_lab');
    expect(renderErrorText(collectStep, previewStep, skipped)).toBe('');
    expect(renderField(collectStep, previewStep, 'partial_data', shards)).toBe('true');
  });
});
