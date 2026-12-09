/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionOptionData, ActionsMenuInsertionContext } from '../types';
import { isActionGroup } from '../types';

const TRIGGERS_GROUP_ID = 'triggers';
const FLOW_CONTROL_GROUP_ID = 'flowControl';
/** Steps the server rejects outside a foreach or while body. */
const LOOP_ONLY_ACTION_IDS: ReadonlySet<string> = new Set(['loop.break', 'loop.continue']);

const omitLoopOnlyActions = (options: ActionOptionData[]): ActionOptionData[] =>
  options.map((opt) =>
    opt.id === FLOW_CONTROL_GROUP_ID && isActionGroup(opt)
      ? { ...opt, options: opt.options.filter((leaf) => !LOOP_ONLY_ACTION_IDS.has(leaf.id)) }
      : opt
  );

/** Remove trigger leaves whose ids are in `disabledTriggerIds` (e.g. Manual once one exists). */
export const omitDisabledTriggers = (
  options: ActionOptionData[],
  disabledTriggerIds: readonly string[] | undefined
): ActionOptionData[] => {
  if (!disabledTriggerIds?.length) return options;
  const disabled = new Set(disabledTriggerIds);
  return options.map((opt) => {
    if (opt.id !== TRIGGERS_GROUP_ID || !isActionGroup(opt)) return opt;
    return { ...opt, options: opt.options.filter((leaf) => !disabled.has(leaf.id)) };
  });
};

/**
 * Filters the shared Actions catalog for an insertion context.
 * One function for every insertion mode — never fork lists. Disabled trigger ids are applied
 * separately by `omitDisabledTriggers`.
 *
 * Break and Continue are offered only for a `step` inside a loop body (`insideLoop`): the YAML
 * editor menu has no context, so it never lists them, as its autocomplete does outside a loop.
 *
 * - `trigger`: only the Triggers group's leaves
 * - `step`: hide Triggers
 * - `error`: hide Triggers and Flow control (same as canvas error-port eligibility)
 */
export const filterOptionsForInsertionContext = (
  allOptions: ActionOptionData[],
  context: ActionsMenuInsertionContext | undefined
): ActionOptionData[] => {
  const insideLoop = context?.mode === 'step' && context.insideLoop === true;
  const options = insideLoop ? allOptions : omitLoopOnlyActions(allOptions);
  if (!context) return options;

  if (context.mode === 'trigger') {
    const triggers = options.find((o) => o.id === TRIGGERS_GROUP_ID);
    return triggers && isActionGroup(triggers) ? triggers.options : [];
  }

  const withoutTriggers = options.filter((o) => o.id !== TRIGGERS_GROUP_ID);
  if (context.mode === 'error') {
    return withoutTriggers.filter((o) => o.id !== FLOW_CONTROL_GROUP_ID);
  }
  return withoutTriggers;
};
