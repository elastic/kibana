/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionOptionData, ActionsMenuInsertionContext } from '../types';
import { isActionConnectorGroup, isActionGroup } from '../types';

const TRIGGERS_GROUP_ID = 'triggers';
const FLOW_CONTROL_GROUP_ID = 'flowControl';
const SECTION_OPTION_ID = 'section';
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
 * - `step`: hide Triggers; inside a section, also hide Section (sections cannot be nested)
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
  if (context.mode === 'step' && context.insideSection) {
    return withoutTriggers.map((opt) =>
      opt.id === FLOW_CONTROL_GROUP_ID && isActionGroup(opt)
        ? { ...opt, options: opt.options.filter((leaf) => leaf.id !== SECTION_OPTION_ID) }
        : opt
    );
  }
  return withoutTriggers;
};

/**
 * The tree the search runs over. Search only matches the children of each top-level entry, so a
 * leaf trigger listed at the root of the browse list (Manual, Scheduled, Alert) would never match.
 * In `trigger` mode the leaves are grouped under the Triggers entry, and trigger groups such as
 * Cases stay top-level, as the browse list shows them. Other modes search the list they browse.
 */
export const getSearchTreeForInsertionContext = (
  options: ActionOptionData[],
  context: ActionsMenuInsertionContext | undefined
): ActionOptionData[] => {
  if (context?.mode !== 'trigger') return filterOptionsForInsertionContext(options, context);
  const triggers = options.find((o) => o.id === TRIGGERS_GROUP_ID);
  if (!triggers || !isActionGroup(triggers)) return [];
  const isGroup = (option: ActionOptionData) =>
    isActionGroup(option) || isActionConnectorGroup(option);
  const leaves = triggers.options.filter((option) => !isGroup(option));
  const groups = triggers.options.filter(isGroup);
  return leaves.length > 0 ? [{ ...triggers, options: leaves }, ...groups] : groups;
};
