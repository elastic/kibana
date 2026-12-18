/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { MaintenanceMode } from '../../../../../common/dreaming';
import type {
  PutRunSettingsKnobs,
  PutRunSettingsRequest,
  RunSettingsResponse,
  TidyUpValue,
} from '../../../../../common/http_api/run_settings';
import {
  DEFAULT_BASED_ON_TIER,
  MIXED,
  TIER_PRESETS,
  overwritesOfTier,
  type Budget,
  type BudgetTier,
  type OverwriteRow,
} from '../../../../../common/run_settings_model';
import { useRunSettingsActions } from '../../../hooks/use_run_settings_actions';

/** The values the Customize settings show: the saved ones with the unsaved edits on top. */
export interface DraftKnobs {
  dreaming: boolean;
  /** `mixed` when the automations it sets run at different intervals. */
  learnEvery: string | typeof MIXED;
  linkRelationships: boolean;
  tidyUp: TidyUpValue;
  /** Missing while feedback analysis is not set up. */
  analyzeFeedbackEvery: string | null;
}

export interface BudgetSwitch {
  tier: BudgetTier;
  overwrites: OverwriteRow[];
  /** Why the tier cannot be applied as it is. */
  blocked?: string;
}

export interface RunSettingsDraft {
  budget: Budget;
  basedOn: BudgetTier | undefined;
  knobs: DraftKnobs;
  dirtyCount: number;
  /** The tier switch waiting for the user to confirm it, with what it overwrites. */
  pendingSwitch: BudgetSwitch | undefined;
  /** Picks a tier, or Custom. Choosing a tier on a Custom budget asks first. */
  chooseBudget: (budget: Budget) => Promise<void>;
  confirmSwitch: () => void;
  cancelSwitch: () => void;
  setKnobs: (edit: PutRunSettingsKnobs) => void;
  /** Builds the request that saves the edits; missing when there are none. */
  request: PutRunSettingsRequest | undefined;
  discard: () => void;
  isCheckingSwitch: boolean;
}

interface Edits {
  /** A tier the user picked and has not saved. */
  tier?: BudgetTier;
  /** The user chose Custom, with or without a setting changed yet. */
  customChosen?: boolean;
  basedOn?: BudgetTier;
  /** What a picked, unsaved tier put into the settings, which is not a change of the user's. */
  preset?: PutRunSettingsKnobs;
  knobs: PutRunSettingsKnobs;
}

const NO_EDITS: Edits = { knobs: {} };

/** What a tier writes to the settings that can be changed now, as edits. */
const presetKnobs = (
  tier: BudgetTier,
  saved: RunSettingsResponse['knobs']
): PutRunSettingsKnobs => {
  const preset = TIER_PRESETS[tier];
  // Turning Dreaming on makes the settings that need it available, so they start from the tier too.
  const dreamingComesOn = saved.dreaming.available === 'available' && !saved.dreaming.value;
  const canSet = (knob: keyof RunSettingsResponse['knobs']) =>
    saved[knob].available === 'available' ||
    (saved[knob].available === 'disabled' && dreamingComesOn && knob !== 'dreaming');
  return {
    ...(canSet('dreaming') && !saved.dreaming.value && { dreaming: true }),
    ...(canSet('learn_every') && { learn_every: preset.learnEvery }),
    ...(canSet('tidy_up') && {
      tidy_up: {
        enabled: preset.tidyUp.enabled,
        ...(preset.tidyUp.every !== undefined && { every: preset.tidyUp.every }),
      },
    }),
    ...(canSet('analyze_feedback_every') && {
      analyze_feedback_every: preset.analyzeFeedbackEvery,
    }),
  };
};

const hasKnobEdits = (knobs: PutRunSettingsKnobs): boolean => Object.keys(knobs).length > 0;

const mergeTidyUp = (
  saved: TidyUpValue,
  edit: { enabled?: boolean; every?: string; mode?: MaintenanceMode } | undefined
): TidyUpValue => ({
  enabled: edit?.enabled ?? saved.enabled,
  every: edit?.every ?? saved.every,
  mode: edit?.mode ?? saved.mode,
});

/**
 * The unsaved edits of the Effort and cost panel. The budget reads Custom as soon as a setting is
 * edited; choosing a tier from Custom lists what it overwrites first.
 */
export const useRunSettingsDraft = (
  aiIndexId: string,
  runSettings: RunSettingsResponse
): RunSettingsDraft => {
  const { dryRun } = useRunSettingsActions(aiIndexId);
  const [edits, setEdits] = useState<Edits>(NO_EDITS);
  const [pendingSwitch, setPendingSwitch] = useState<BudgetSwitch>();
  const [isCheckingSwitch, setIsCheckingSwitch] = useState(false);

  const { knobs: saved } = runSettings;
  const knobs = useMemo<DraftKnobs>(
    () => ({
      // A tier picked while Dreaming is off turns it on when saved.
      dreaming:
        edits.knobs.dreaming ??
        (edits.tier !== undefined && saved.dreaming.available === 'available'
          ? true
          : saved.dreaming.value),
      learnEvery: edits.knobs.learn_every ?? saved.learn_every.value,
      linkRelationships: edits.knobs.link_relationships ?? saved.link_relationships.value,
      tidyUp: mergeTidyUp(saved.tidy_up.value, edits.knobs.tidy_up),
      analyzeFeedbackEvery:
        edits.knobs.analyze_feedback_every ?? saved.analyze_feedback_every.value,
    }),
    [edits.knobs, edits.tier, saved]
  );

  const savedTier: BudgetTier =
    runSettings.budget === 'custom'
      ? (runSettings.based_on ?? DEFAULT_BASED_ON_TIER)
      : runSettings.budget;
  const isEditingKnobs = hasKnobEdits(edits.knobs) || edits.customChosen === true;
  const budget: Budget = isEditingKnobs ? 'custom' : (edits.tier ?? runSettings.budget);
  const basedOn: BudgetTier | undefined =
    budget === 'custom' ? (edits.basedOn ?? savedTier) : undefined;

  const applyTier = useCallback(
    (tier: BudgetTier) => {
      const isSaved = runSettings.budget === tier;
      setEdits(isSaved ? NO_EDITS : { tier, knobs: {} });
      setPendingSwitch(undefined);
    },
    [runSettings.budget]
  );

  const chooseBudget = useCallback(
    async (target: Budget) => {
      if (target === 'custom') {
        if (budget !== 'custom') {
          // A tier picked and not saved is what Custom starts from, so the settings show its
          // values and not the saved ones.
          const preset = edits.tier ? presetKnobs(edits.tier, saved) : undefined;
          setEdits({
            customChosen: true,
            basedOn: edits.tier ?? savedTier,
            ...(preset && { preset }),
            knobs: preset ?? {},
          });
        }
        return;
      }
      // The server says what the tier would overwrite, and whether it cannot be applied at all.
      setIsCheckingSwitch(true);
      const result = await dryRun({ budget: target });
      setIsCheckingSwitch(false);
      if (!result) {
        return;
      }
      if (budget !== 'custom') {
        if (result.blocked_reason !== undefined) {
          setPendingSwitch({ tier: target, overwrites: [], blocked: result.blocked_reason });
          return;
        }
        applyTier(target);
        return;
      }
      // From Custom: the server lists what the saved settings and the installed schedules have
      // that the tier would overwrite. A setting edited here is compared as edited instead.
      let overwrites: OverwriteRow[] = result.overwrites;
      if (hasKnobEdits(edits.knobs)) {
        const edited = overwritesOfTier(target, {
          dreaming: knobs.dreaming,
          learnEvery:
            knobs.learnEvery === MIXED ? TIER_PRESETS[savedTier].learnEvery : knobs.learnEvery,
          linkRelationships: knobs.linkRelationships,
          tidyUp: knobs.tidyUp,
          ...(knobs.analyzeFeedbackEvery !== null && {
            analyzeFeedbackEvery: knobs.analyzeFeedbackEvery,
          }),
        });
        const isEdited = (knob: OverwriteRow['knob']) => knob in edits.knobs;
        const fromServer = (knob: OverwriteRow['knob']) =>
          result.overwrites.find((row) => row.knob === knob);
        const knobsListed = new Set([...result.overwrites, ...edited].map(({ knob }) => knob));
        overwrites = [...knobsListed].flatMap((knob) => {
          const row = isEdited(knob)
            ? edited.find((candidate) => candidate.knob === knob)
            : (fromServer(knob) ?? edited.find((candidate) => candidate.knob === knob));
          return row ? [row] : [];
        });
      }
      if (overwrites.length === 0 && result.blocked_reason === undefined) {
        applyTier(target);
        return;
      }
      setPendingSwitch({
        tier: target,
        overwrites,
        ...(result.blocked_reason !== undefined && { blocked: result.blocked_reason }),
      });
    },
    [applyTier, budget, dryRun, edits.knobs, edits.tier, knobs, saved, savedTier]
  );

  const setKnobs = useCallback(
    (edit: PutRunSettingsKnobs) => {
      setEdits((current) => ({
        ...current,
        customChosen: true,
        basedOn: current.basedOn ?? current.tier ?? savedTier,
        tier: undefined,
        knobs: {
          ...current.knobs,
          ...edit,
          ...(edit.tidy_up && { tidy_up: { ...current.knobs.tidy_up, ...edit.tidy_up } }),
        },
      }));
    },
    [savedTier]
  );

  const request = useMemo<PutRunSettingsRequest | undefined>(() => {
    if (isEditingKnobs) {
      return {
        budget: 'custom',
        ...(basedOn && { based_on: basedOn }),
        ...(hasKnobEdits(edits.knobs) && { knobs: edits.knobs }),
      };
    }
    return edits.tier ? { budget: edits.tier } : undefined;
  }, [basedOn, edits.knobs, edits.tier, isEditingKnobs]);

  // A tier carried into Custom counts once, and only what the user then changed counts on top.
  const changedFromPreset = edits.preset
    ? Object.keys({ ...edits.preset, ...edits.knobs }).filter(
        (key) =>
          JSON.stringify(edits.knobs[key as keyof PutRunSettingsKnobs]) !==
          JSON.stringify(edits.preset?.[key as keyof PutRunSettingsKnobs])
      ).length
    : undefined;
  const dirtyCount = isEditingKnobs
    ? changedFromPreset !== undefined
      ? 1 + changedFromPreset
      : Math.max(1, Object.keys(edits.knobs).length)
    : edits.tier
      ? 1
      : 0;

  return {
    budget,
    basedOn,
    knobs,
    dirtyCount,
    pendingSwitch,
    chooseBudget,
    confirmSwitch: () =>
      pendingSwitch && pendingSwitch.blocked === undefined && applyTier(pendingSwitch.tier),
    cancelSwitch: () => setPendingSwitch(undefined),
    setKnobs,
    request,
    discard: () => {
      setEdits(NO_EDITS);
      setPendingSwitch(undefined);
    },
    isCheckingSwitch,
  };
};
