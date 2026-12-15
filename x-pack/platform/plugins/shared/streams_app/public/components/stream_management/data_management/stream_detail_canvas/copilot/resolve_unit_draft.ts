/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { streamsUnitSchema } from '@kbn/streams-schema';
import type { UnitDraftUiEventData } from '@kbn/streams-plugin/common';
import type { Unit } from '../../../../../services/unit_repository';
import { withMapPlaceholderOf } from './map_placeholder';

export type UnitDraftIgnoreReason = 'other_unit' | 'read_only' | 'busy' | 'invalid' | 'no_change';

export type UnitDraftResolution =
  | { kind: 'stage'; unit: Unit }
  | { kind: 'ignore'; reason: UnitDraftIgnoreReason };

/**
 * What the Map does with a draft the agent sent: stage it as an unsaved edit, or leave the Map
 * alone. The draft replaces the pipelines and keeps what only the Map knows, such as positions.
 */
export const resolveUnitDraft = ({
  draft,
  unitId,
  current,
  readOnly,
  isBusy,
}: {
  draft: UnitDraftUiEventData;
  unitId: string;
  current: Unit;
  readOnly: boolean;
  /** A save, discard or reload is running, during which the Map takes no edits. */
  isBusy: boolean;
}): UnitDraftResolution => {
  if (draft.unit_id !== unitId) {
    return { kind: 'ignore', reason: 'other_unit' };
  }
  if (readOnly) {
    return { kind: 'ignore', reason: 'read_only' };
  }
  if (isBusy) {
    return { kind: 'ignore', reason: 'busy' };
  }
  // The event crossed the network, so it is checked like any other input.
  const parsed = streamsUnitSchema.safeParse(draft.unit);
  if (!parsed.success) {
    return { kind: 'ignore', reason: 'invalid' };
  }
  // The draft was made from what the user sees, which leaves out the Map's placeholder.
  const unit = withMapPlaceholderOf(parsed.data, current.unit);
  if (isEqual(unit, current.unit)) {
    return { kind: 'ignore', reason: 'no_change' };
  }
  return { kind: 'stage', unit: { ...current, unit } };
};
