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
import { withMapPlaceholderOf, withoutMapPlaceholder } from './map_placeholder';
import { toChatUnit } from './unit_copilot_chat';

type UnitConfiguration = Unit['unit'];

export type UnitDraftIgnoreReason =
  | 'other_unit'
  | 'read_only'
  | 'busy'
  | 'invalid'
  | 'stale'
  | 'no_change';

export type UnitDraftResolution =
  | { kind: 'stage'; unit: Unit }
  | { kind: 'ignore'; reason: UnitDraftIgnoreReason };

// `based_on` went through the unit schema and JSON on its way here, so the Map's unit is compared
// with the defaults the first adds and without the undefined values the second drops.
const comparable = (unit: UnitConfiguration): UnitConfiguration => {
  const parsed = streamsUnitSchema.safeParse(unit);
  return JSON.parse(JSON.stringify(parsed.success ? parsed.data : unit));
};

// A draft is made from the unit the chat was given. A second draft of the same answer is made from
// the first, which the Map holds as it was staged.
const isMadeFromMap = (basedOn: UnitConfiguration, current: Unit): boolean =>
  [toChatUnit(current), withoutMapPlaceholder(current.unit)].some((shown) =>
    isEqual(comparable(shown), comparable(basedOn))
  );

/** Decides whether the Map stages a draft the agent sent as an unsaved edit, or leaves the Map alone. */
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
  const basedOn = streamsUnitSchema.safeParse(draft.based_on);
  if (!parsed.success || !basedOn.success) {
    return { kind: 'ignore', reason: 'invalid' };
  }
  // The draft replaces the whole unit, so one made from an older Map would undo edits made since.
  if (!isMadeFromMap(basedOn.data, current)) {
    return { kind: 'ignore', reason: 'stale' };
  }
  // The draft was made from what the user sees, which leaves out the Map's placeholder.
  const unit = withMapPlaceholderOf(parsed.data, current.unit);
  if (isEqual(unit, current.unit)) {
    return { kind: 'ignore', reason: 'no_change' };
  }
  return { kind: 'stage', unit: { ...current, unit } };
};
