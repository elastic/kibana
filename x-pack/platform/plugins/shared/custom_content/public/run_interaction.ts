/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FilterManager } from '@kbn/data-plugin/public';
import type { FilterableSource } from '@kbn/data-source';
import { assertNever } from '@kbn/std';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import type { CustomContentInteraction } from '@kbn/custom-content-renderer';
import { applyFilterInteraction } from './apply_filter_interaction';

/** What the panel offers an interaction to act on. Add to it when an action needs more. */
export interface InteractionHost {
  /** The dataset that each of the panel's queries reads, by query, once resolved. */
  querySources: ReadonlyMap<string, FilterableSource> | undefined;
  /** The dashboard's filters, to reuse a filter that is already there. */
  filterManager: FilterManager;
  uiActions: UiActionsStart;
  /** The panel's own API, passed along as the source of what the action does. */
  embeddable: unknown;
}

/**
 * Runs what a click asked for. The `switch` is exhaustive on purpose: a new member of
 * `CustomContentInteraction` fails to compile here until it has a handler.
 */
export const runInteraction = async (
  interaction: CustomContentInteraction,
  host: InteractionHost
): Promise<void> => {
  // Switching on the alias narrows `interaction` in each case.
  const { action } = interaction;
  switch (action) {
    case 'filter':
      return applyFilterInteraction(interaction, host);
    default:
      return assertNever(action);
  }
};
