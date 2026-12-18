/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { useCallback, useMemo, useState } from 'react';
import {
  DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION,
  maintenanceConfigOf,
  type AiIndexDreamingConfig,
  type DreamingEntities,
  type MaintenanceConflictResolution,
} from '../../../../../common/dreaming';
import {
  CUSTOM_TEMPLATE_ID,
  buildDreamingTemplateConfig,
  matchingTemplateId,
  type LoadedDreamingTemplate,
} from '../../../../../common/dreaming_templates';
import { useDreamingTemplates } from '../../../hooks/use_dreaming_templates';
import type { BudgetTier } from '../../../../../common/run_settings_model';
import { useRunSettingsActions } from '../../../hooks/use_run_settings_actions';
import { useSaveDreamingConfig } from '../../../hooks/use_save_dreaming_config';
import {
  draftErrorOf,
  draftOf,
  isDraftValid,
  typesOfDraft,
  type DreamingConfigDraft,
} from '../../dreaming_config/dreaming_config_editor';

const sameTypes = (a: DreamingConfigDraft, b: DreamingConfigDraft): boolean =>
  isEqual(typesOfDraft(a), typesOfDraft(b)) && isDraftValid(a) === isDraftValid(b);

export interface DreamingContentEditor {
  draft: DreamingConfigDraft;
  setDraft: (next: DreamingConfigDraft) => void;
  instructions: string;
  setInstructions: (next: string) => void;
  conflictResolution: MaintenanceConflictResolution;
  setConflictResolution: (next: MaintenanceConflictResolution) => void;
  suggestedEntities: DreamingEntities | undefined;
  templates: readonly LoadedDreamingTemplate[];
  templatesError: Error | undefined;
  isLoadingTemplates: boolean;
  /** The picked starting point; only on a dreaming that is not set up. */
  startingPoint: string | undefined;
  pickStartingPoint: (id: string) => void;
  dirtyCount: number;
  /** Why the types can't be saved, or `undefined` when they can. */
  draftError: string | undefined;
  canSave: boolean;
  isSaving: boolean;
  save: () => Promise<boolean>;
  discard: () => void;
}

/**
 * The content of an AI index's dreaming: its instructions and what it learns. It never edits how
 * often dreaming runs; the budget does. The first save of a dreaming that is not set up turns it
 * on, and the server lands it on the stored budget.
 */
export const useDreamingContentEditor = (
  aiIndexId: string,
  dreaming: AiIndexDreamingConfig,
  {
    isSetUp,
    budgetOnFirstSave,
  }: {
    isSetUp: boolean;
    /**
     * The tier the Effort and cost panel shows. The first save of a dreaming that is not set up
     * stores it first, so dreaming lands on that tier and not on the defaults.
     */
    budgetOnFirstSave?: BudgetTier;
  }
): DreamingContentEditor => {
  const { templates, isLoading: isLoadingTemplates, error } = useDreamingTemplates();
  const { saveConfig, isSaving } = useSaveDreamingConfig();
  const { save: saveRunSettings } = useRunSettingsActions(aiIndexId);
  const savedDraft = useMemo(() => draftOf(dreaming), [dreaming]);
  const savedInstructions = dreaming.instructions ?? '';
  const [editedDraft, setDraft] = useState<DreamingConfigDraft>();
  const [editedInstructions, setInstructions] = useState<string>();
  const [editedConflictResolution, setConflictResolution] =
    useState<MaintenanceConflictResolution>();
  const [startingPoint, setStartingPoint] = useState<string>();

  const draft = editedDraft ?? savedDraft;
  const instructions = editedInstructions ?? savedInstructions;
  const savedConflictResolution =
    dreaming.maintenance?.conflict_resolution ?? DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION;
  const conflictResolution = editedConflictResolution ?? savedConflictResolution;
  const suggestedId = matchingTemplateId(dreaming, templates);
  const suggestedEntities =
    templates.find(({ id }) => id === suggestedId)?.dreaming.entities ?? undefined;

  const pickStartingPoint = useCallback(
    (id: string) => {
      setStartingPoint(id);
      if (id === CUSTOM_TEMPLATE_ID) {
        setDraft(draftOf({}));
        setInstructions('');
        return;
      }
      const template = templates.find((candidate) => candidate.id === id);
      if (!template) {
        return;
      }
      setDraft(draftOf(template.dreaming));
      setInstructions(buildDreamingTemplateConfig(template, template.summary).instructions ?? '');
    },
    [templates]
  );

  const typesChanged = editedDraft !== undefined && !sameTypes(editedDraft, savedDraft);
  const instructionsChanged = instructions !== savedInstructions;
  const conflictResolutionChanged = conflictResolution !== savedConflictResolution;
  const dirtyCount = isSetUp
    ? Number(typesChanged) + Number(instructionsChanged) + Number(conflictResolutionChanged)
    : startingPoint !== undefined || typesChanged || instructionsChanged
      ? 1
      : 0;
  const draftError = draftErrorOf(draft);
  const canSave = draftError === undefined;

  const discard = useCallback(() => {
    setDraft(undefined);
    setInstructions(undefined);
    setConflictResolution(undefined);
    setStartingPoint(undefined);
  }, []);

  const save = useCallback(async (): Promise<boolean> => {
    if (
      !isSetUp &&
      budgetOnFirstSave &&
      !(await saveRunSettings({ budget: budgetOnFirstSave, budget_only: true }))
    ) {
      return false;
    }
    const { instructions: _savedInstructions, ...rest } = dreaming;
    const trimmed = instructions.trim();
    const config: AiIndexDreamingConfig = {
      ...rest,
      // The first save turns dreaming on; afterwards the budget and the Dreaming setting own it.
      enabled: isSetUp ? dreaming.enabled : true,
      ...(trimmed && { instructions: trimmed }),
      ...typesOfDraft(draft),
      ...(conflictResolutionChanged && {
        maintenance: {
          ...dreaming.maintenance,
          enabled: maintenanceConfigOf(dreaming.maintenance).enabled,
          conflict_resolution: conflictResolution,
        },
      }),
    };
    const isSaved = await saveConfig({ aiIndexId, config });
    if (isSaved) {
      discard();
    }
    return isSaved;
  }, [
    aiIndexId,
    budgetOnFirstSave,
    conflictResolution,
    conflictResolutionChanged,
    discard,
    draft,
    dreaming,
    instructions,
    isSetUp,
    saveConfig,
    saveRunSettings,
  ]);

  return {
    draft,
    setDraft,
    instructions,
    setInstructions,
    conflictResolution,
    setConflictResolution,
    suggestedEntities,
    templates,
    templatesError: error,
    isLoadingTemplates,
    startingPoint,
    pickStartingPoint,
    dirtyCount,
    draftError,
    canSave,
    isSaving,
    save,
    discard,
  };
};
