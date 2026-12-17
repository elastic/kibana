/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ResolveWorkerRunVerdictStepInput,
  ResolveWorkerRunVerdictStepOutput,
} from '../../../common/step_types/resolve_worker_run_verdict';

const verdict = (
  run_outcome: ResolveWorkerRunVerdictStepOutput['run_outcome'],
  degraded_reason: ResolveWorkerRunVerdictStepOutput['degraded_reason'],
  should_fail: boolean,
  message = ''
): ResolveWorkerRunVerdictStepOutput => ({ run_outcome, degraded_reason, should_fail, message });

/**
 * The one policy for how a Worker run that waits on its work items ends. A run that lost every
 * item, or could not read its source, produced nothing and must end failed: the failed-scan
 * callout lists failed executions only. A run that lost some items keeps `completed`, because the
 * engine has no partial status, and reports `degraded_partial` unless the Worker opts in to
 * failing it. The first match wins.
 */
export const resolveWorkerRunVerdict = ({
  fail_on_partial: failOnPartial,
  item_label: itemLabel,
  items_failed: failed,
  items_total: total,
  results_produced: produced,
  source_read_failed: sourceReadFailed,
  where_to_look: whereToLook,
}: ResolveWorkerRunVerdictStepInput): ResolveWorkerRunVerdictStepOutput => {
  const causeHint = `See ${whereToLook} for the cause.`;

  if (sourceReadFailed) {
    return verdict(
      'failed_source_unavailable',
      'dependency_unavailable',
      true,
      'The work this run needed could not be read, so nothing was processed.'
    );
  }
  if (total === 0) {
    return verdict('empty_nothing_pending', 'none', false);
  }
  if (failed >= total) {
    return verdict(
      'failed_all_items',
      'dependency_unavailable',
      true,
      `All ${itemLabel} failed (${total} of ${total}), so this run produced nothing. ${causeHint}`
    );
  }
  if (failed > 0) {
    return verdict(
      'degraded_partial',
      'dependency_unavailable',
      failOnPartial,
      failOnPartial ? `${failed} of ${total} ${itemLabel} failed. ${causeHint}` : ''
    );
  }
  return produced > 0
    ? verdict('produced', 'none', false)
    : verdict('empty_nothing_found', 'none', false);
};
