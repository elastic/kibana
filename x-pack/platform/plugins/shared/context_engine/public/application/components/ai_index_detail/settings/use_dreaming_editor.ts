/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { useMemo, useState } from 'react';
import {
  DEFAULT_DREAMING_INTERVAL,
  maintenanceConfigOf,
  type AiIndexDreamingConfig,
  type DreamingEntities,
  type ResolvedMaintenanceConfig,
} from '../../../../../common/dreaming';
import {
  applyBudgetTier,
  isBudgetTier,
  type AiIndexBudget,
} from '../../../../../common/dreaming_budget';
import { matchingTemplateId } from '../../../../../common/dreaming_templates';
import { validateDreamingInterval } from '../../../../../common/validation';
import { useDreamingTemplates } from '../../../hooks/use_dreaming_templates';
import { useSaveDreamingConfig } from '../../../hooks/use_save_dreaming_config';
import {
  draftBuildsAnything,
  draftOf,
  typesOfDraft,
  type DreamingConfigDraft,
} from '../../dreaming_config/dreaming_config_editor';
import { maintenanceErrorsOf } from './maintenance_settings';

const sameTypes = (a: DreamingConfigDraft, b: DreamingConfigDraft): boolean =>
  JSON.stringify(typesOfDraft(a)) === JSON.stringify(typesOfDraft(b));

export interface DreamingEditorState {
  draft: DreamingConfigDraft;
  setDraft: (next: DreamingConfigDraft) => void;
  suggestedEntities: DreamingEntities | undefined;
  instructions: string;
  setInstructions: (next: string) => void;
  enabled: boolean;
  setEnabled: (next: boolean) => void;
  interval: string;
  setScheduleInterval: (next: string) => void;
  intervalError: string | undefined;
  maintenance: ResolvedMaintenanceConfig;
  setMaintenance: (next: ResolvedMaintenanceConfig) => void;
  /** The budget tier the settings are set from, or `custom`. */
  budget: AiIndexBudget;
  /** Picking a tier fills the schedule and maintenance with its values; Custom keeps what is shown. */
  setBudget: (next: AiIndexBudget) => void;
  isDirty: boolean;
  canSave: boolean;
  isSaving: boolean;
  save: () => Promise<boolean>;
  discard: () => void;
}

export const useDreamingEditor = (
  aiIndexId: string,
  dreaming: AiIndexDreamingConfig,
  savedBudget: AiIndexBudget = 'custom'
): DreamingEditorState => {
  const saved = useMemo(() => draftOf(dreaming), [dreaming]);
  const [edited, setDraft] = useState<DreamingConfigDraft>();
  const [editedInstructions, setInstructions] = useState<string>();
  const [editedEnabled, setEnabled] = useState<boolean>();
  const [editedInterval, setScheduleInterval] = useState<string>();
  const [editedMaintenance, setMaintenance] = useState<ResolvedMaintenanceConfig>();
  const [editedBudget, setEditedBudget] = useState<AiIndexBudget>();
  const { saveConfig, isSaving } = useSaveDreamingConfig();
  const { templates } = useDreamingTemplates();

  const draft = edited ?? saved;
  const savedInstructions = dreaming.instructions ?? '';
  const instructions = editedInstructions ?? savedInstructions;
  const enabled = editedEnabled ?? dreaming.enabled;
  const savedInterval = dreaming.schedule?.interval ?? DEFAULT_DREAMING_INTERVAL;
  const interval = editedInterval ?? savedInterval;
  const intervalError = enabled ? validateDreamingInterval(interval.trim()) : undefined;
  const savedMaintenance = useMemo(
    () => maintenanceConfigOf(dreaming.maintenance),
    [dreaming.maintenance]
  );
  const maintenance = editedMaintenance ?? savedMaintenance;
  const maintenanceIsValid = Object.keys(maintenanceErrorsOf(maintenance)).length === 0;
  const budget = editedBudget ?? savedBudget;
  const isDirty =
    (editedBudget !== undefined && editedBudget !== savedBudget) ||
    (edited !== undefined && !sameTypes(edited, saved)) ||
    instructions !== savedInstructions ||
    enabled !== dreaming.enabled ||
    interval.trim() !== savedInterval ||
    !isEqual(maintenance, savedMaintenance);
  const canSave = draftBuildsAnything(draft) && intervalError === undefined && maintenanceIsValid;
  const suggestedId = matchingTemplateId(dreaming, templates);
  const suggestedEntities =
    templates.find(({ id }) => id === suggestedId)?.dreaming.entities ?? undefined;

  const setBudget = (next: AiIndexBudget) => {
    setEditedBudget(next);
    if (!isBudgetTier(next)) {
      return;
    }
    const shown: AiIndexDreamingConfig = {
      enabled,
      schedule: { interval },
      maintenance,
    };
    const applied = applyBudgetTier(shown, next);
    setEnabled(applied.enabled);
    setScheduleInterval(applied.schedule?.interval ?? interval);
    setMaintenance(maintenanceConfigOf(applied.maintenance));
  };

  const discard = () => {
    setEditedBudget(undefined);
    setDraft(undefined);
    setInstructions(undefined);
    setEnabled(undefined);
    setScheduleInterval(undefined);
    setMaintenance(undefined);
  };

  const save = async (): Promise<boolean> => {
    const { instructions: _, schedule: __, ...rest } = dreaming;
    const trimmed = instructions.trim();
    const trimmedInterval = interval.trim();
    const isIntervalValid = validateDreamingInterval(trimmedInterval) === undefined;
    // Invalid interval while schedule is off: intervalError is undefined, so keep the saved value.
    const config: AiIndexDreamingConfig = {
      ...rest,
      enabled,
      schedule: { interval: isIntervalValid ? trimmedInterval : savedInterval },
      ...(trimmed && { instructions: trimmed }),
      ...typesOfDraft(draft),
      ...(editedMaintenance && {
        maintenance: editedMaintenance.enabled
          ? {
              ...editedMaintenance,
              schedule: {
                interval: editedMaintenance.schedule.interval.trim(),
              },
            }
          : { ...savedMaintenance, enabled: false },
      }),
    };
    const isSaved = await saveConfig({
      aiIndexId,
      config,
      ...(editedBudget !== undefined && { budget: editedBudget }),
    });
    if (isSaved) {
      discard();
    }
    return isSaved;
  };

  return {
    draft,
    setDraft,
    suggestedEntities,
    instructions,
    setInstructions,
    enabled,
    setEnabled,
    interval,
    setScheduleInterval,
    intervalError,
    maintenance,
    setMaintenance,
    budget,
    setBudget,
    isDirty,
    canSave,
    isSaving,
    save,
    discard,
  };
};
