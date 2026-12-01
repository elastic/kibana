/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DataStreamEditsFailure,
  DataStreamEditsResult,
  DataStreamResults,
  FieldTypeChange,
  FieldTypeEdit,
  FieldMapping,
  FieldTypeError,
  FieldTypeOverride,
  PipelineDefinition,
  PipelineErrors,
} from '../../../../../common';
import {
  readBackFieldTypeProcessors,
  stripFieldTypeProcessors,
  syncFieldTypeProcessors,
} from '../../../../../common';
import { useApplyDataStreamEdits } from '../../../../common';
import { useTelemetry } from '../../../telemetry_context';
import * as i18n from './translations';
import { diffPipelineLines, unwrapPipelineDocument } from './utils';

type PendingTypes = Record<string, string>;

interface UseDataStreamDraftParams {
  integrationId: string;
  dataStreamId: string;
  data: DataStreamResults | undefined;
  isEditable: boolean;
}

const EMPTY_DOCUMENTS: Array<Record<string, unknown>> = [];
const EMPTY_OVERRIDES: FieldTypeOverride[] = [];
const EMPTY_PENDING: PendingTypes = {};
const EMPTY_NAMES: string[] = [];
const LIVE_CHECK_DELAY_MS = 800;

const stringifyPipeline = (pipeline: object): string => JSON.stringify(pipeline, null, 2);

const isPipelineDefinition = (value: unknown): value is PipelineDefinition =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  (!('processors' in value) || Array.isArray(value.processors));

/** Throws with a readable message when the text is not a pipeline object. */
const parsePipeline = (text: string): PipelineDefinition => {
  const parsed: unknown = JSON.parse(text);
  if (!isPipelineDefinition(parsed)) {
    throw new Error(i18n.EDIT_PIPELINE_FLYOUT.pipelineNotObjectError);
  }
  return parsed;
};

/** The pipeline text without generated field type processors, so only hand edits differ. */
const toHandEditedText = (text: string): string => {
  try {
    return stringifyPipeline(stripFieldTypeProcessors(parsePipeline(text)));
  } catch {
    return text;
  }
};

const unwrapDocuments = (
  documents: Array<Record<string, unknown>>
): Array<Record<string, unknown>> =>
  documents
    .map((document) => unwrapPipelineDocument(document))
    .filter((document): document is Record<string, unknown> => document !== undefined);

const toChanges = (pendingTypes: PendingTypes): FieldTypeChange[] =>
  Object.entries(pendingTypes).map(([name, type]) => ({ name, type }));

const byName = (errors: FieldTypeError[]): Record<string, FieldTypeError> =>
  Object.fromEntries(errors.map((error) => [error.name, error]));

// Field errors that need a fix in the pipeline text rather than another type in the Table.
const PIPELINE_ONLY_ISSUES: ReadonlySet<string> = new Set([
  'approved_field_locked',
  'duplicate_generated_processor',
  'invalid_convert_type',
  'mixed_array_shape',
  'unsupported_generated_processor',
]);

/** Whether picking other field types in the Table can fix every problem of a failed preview. */
const NON_LEAF_TYPES: ReadonlySet<string> = new Set(['group', 'object', 'nested']);

/**
 * Whether the Table can fix a failed preview: only field type errors, each on a field the Table
 * lists with a type picker.
 */
export const isFixableInTable = (
  {
    field_errors: fieldErrors,
    pipeline_errors: pipelineErrors,
    removed_approved_fields: removedApprovedFields,
  }: DataStreamEditsFailure,
  fieldMappings: readonly FieldMapping[] = [],
  isDataStreamApproved = false
): boolean => {
  // Approved types can't change, so only the pipeline can fix these errors.
  if (isDataStreamApproved) return false;
  const editableFields = new Set(
    fieldMappings
      .filter(({ is_ecs: isEcs, type }) => !isEcs && !NON_LEAF_TYPES.has(type))
      .map(({ name }) => name)
  );
  return (
    !pipelineErrors &&
    !removedApprovedFields?.length &&
    fieldErrors.length > 0 &&
    fieldErrors.every(
      ({ name, issue, approved_type: approvedType }) =>
        issue !== undefined &&
        !PIPELINE_ONLY_ISSUES.has(issue) &&
        approvedType === undefined &&
        editableFields.has(name)
    )
  );
};

/** Staged types relative to the saved data stream that reproduce the preview. */
export const getPendingFromPreview = (
  preview: DataStreamEditsResult,
  savedOverrides: FieldTypeOverride[]
): PendingTypes => {
  // Type changes can't be saved after approval, so a preview never stages any.
  if (preview.data_stream_approved) return {};
  const savedTypes = new Map(savedOverrides.map(({ name, type }) => [name, type]));
  const previewNames = new Set(preview.field_type_overrides.map(({ name }) => name));
  const pending: PendingTypes = {};

  for (const { name, type } of preview.field_type_overrides) {
    if (savedTypes.get(name) !== type) pending[name] = type;
  }
  const removedNames = savedOverrides
    .map(({ name }) => name)
    .filter((name) => !previewNames.has(name) && !preview.dropped_field_types.includes(name));
  for (const name of removedNames) {
    const type = preview.field_mapping.find((mapping) => mapping.name === name)?.type;
    // The pipeline may now produce the saved type by itself, which needs no change.
    if (type && type !== savedTypes.get(name)) pending[name] = type;
  }
  return pending;
};

/**
 * Keeps one draft of the field types and the ingest pipeline. Switching to the Pipeline tab rebuilds
 * the generated processors in the browser; switching back to the Table tab previews pipeline edits
 * on the server, and pipeline edits are checked there once typing stops. Save stores both. A dirty
 * draft keeps the version it started from, so a refetch can't hide a save from somewhere else.
 */
export const useDataStreamDraft = ({
  integrationId,
  dataStreamId,
  data,
  isEditable,
}: UseDataStreamDraftParams) => {
  const { applyDataStreamEditsMutation } = useApplyDataStreamEdits();
  const { sessionId, reportPipelineEdited } = useTelemetry();
  const [preview, setPreview] = useState<DataStreamEditsResult>();
  const [pendingTypes, setPendingTypes] = useState<PendingTypes>(EMPTY_PENDING);
  const [fieldErrors, setFieldErrors] = useState<Record<string, FieldTypeError>>({});
  const [pipelineErrors, setPipelineErrors] = useState<PipelineErrors>();
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [droppedFieldTypes, setDroppedFieldTypes] = useState<string[]>([]);
  const [pendingBreakingChanges, setPendingBreakingChanges] = useState<string[]>([]);
  const [checkedRemovedFields, setCheckedRemovedFields] = useState<string[]>();
  const [pipelineText, setPipelineText] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [draftVersion, setDraftVersion] = useState<string>();
  const syncedTextRef = useRef('');
  const checkTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const checkIdRef = useRef(0);
  const checkAbortRef = useRef<AbortController>();
  const hasCheckResultsRef = useRef(false);

  const isDataStreamApproved = data?.data_stream_approved ?? false;
  const savedOverrides = data?.field_type_overrides ?? EMPTY_OVERRIDES;
  const savedDocuments = useMemo(() => unwrapDocuments(data?.results ?? EMPTY_DOCUMENTS), [data]);
  const baselineText = useMemo(() => {
    if (!data?.ingest_pipeline) return '';
    return stringifyPipeline(
      syncFieldTypeProcessors(
        data.ingest_pipeline as PipelineDefinition,
        data.field_type_overrides,
        savedDocuments,
        // The saved processors were built from every sample; the results only hold some of them.
        { keepUnchanged: true }
      )
    );
  }, [data, savedDocuments]);

  const fieldMappings = preview?.field_mapping ?? data?.field_mapping;
  const fieldTypeOverrides = preview?.field_type_overrides ?? data?.field_type_overrides;
  const documents = preview?.results ?? data?.results ?? EMPTY_DOCUMENTS;
  const draftDocuments = useMemo(
    () => (preview ? unwrapDocuments(preview.results) : savedDocuments),
    [preview, savedDocuments]
  );
  const hasPending = Object.keys(pendingTypes).length > 0;
  const isDirty = hasPending || pipelineText !== baselineText;
  const baseVersion = draftVersion ?? data?.version;

  useEffect(() => {
    if (!isDirty) {
      setDraftVersion(undefined);
    } else if (data?.version) {
      const startVersion = data.version;
      setDraftVersion((current) => current ?? startVersion);
    }
  }, [data?.version, isDirty]);

  /** Stops a scheduled or running pipeline check, and cancels its request. */
  const cancelCheck = useCallback(() => {
    clearTimeout(checkTimerRef.current);
    checkAbortRef.current?.abort();
    checkIdRef.current += 1;
    setIsChecking(false);
  }, []);

  useEffect(
    () => () => {
      clearTimeout(checkTimerRef.current);
      checkAbortRef.current?.abort();
    },
    []
  );

  const clearDraft = useCallback(
    (text: string) => {
      cancelCheck();
      hasCheckResultsRef.current = false;
      syncedTextRef.current = text;
      setPipelineText(text);
      setPreview(undefined);
      setPendingTypes(EMPTY_PENDING);
      setFieldErrors({});
      setPipelineErrors(undefined);
      setPipelineError(null);
      setDroppedFieldTypes([]);
      setPendingBreakingChanges([]);
      setCheckedRemovedFields(undefined);
    },
    [cancelCheck]
  );

  useEffect(() => {
    clearDraft('');
    setDraftVersion(undefined);
  }, [clearDraft, dataStreamId]);

  useEffect(() => {
    if (preview || hasPending || pipelineText !== syncedTextRef.current) return;
    syncedTextRef.current = baselineText;
    setPipelineText(baselineText);
  }, [baselineText, hasPending, pipelineText, preview]);

  const getDraftEdits = useCallback(
    (pending: PendingTypes): FieldTypeEdit[] => {
      const baseOverrides = fieldTypeOverrides ?? EMPTY_OVERRIDES;
      const originalTypes = new Map(
        baseOverrides.map(({ name, original_type: originalType }) => [name, originalType])
      );
      const edits = new Map<string, FieldTypeEdit>(
        baseOverrides.map((override) => [override.name, override])
      );

      for (const [name, type] of Object.entries(pending)) {
        const originalType =
          originalTypes.get(name) ?? fieldMappings?.find((mapping) => mapping.name === name)?.type;
        if (type === originalType) {
          edits.delete(name);
        } else if (originalType) {
          edits.set(name, { name, type, original_type: originalType });
        }
      }
      return [...edits.values()];
    },
    [fieldMappings, fieldTypeOverrides]
  );

  /**
   * Adds edits to the generated processors in the pipeline text, including ones added by hand, to
   * the staged types. Approved data streams don't accept type changes, so the server reads those
   * edits back and reports them.
   */
  const foldPipelineEdits = useCallback(
    (pipeline: PipelineDefinition): PendingTypes => {
      if (isDataStreamApproved) return pendingTypes;
      const { changes } = readBackFieldTypeProcessors(
        pipeline,
        getDraftEdits(pendingTypes),
        fieldMappings ? { fieldMapping: fieldMappings } : undefined
      );
      if (changes.length === 0) return pendingTypes;
      return {
        ...pendingTypes,
        ...Object.fromEntries(changes.map(({ name, type }) => [name, type])),
      };
    },
    [fieldMappings, getDraftEdits, isDataStreamApproved, pendingTypes]
  );

  const stageType = useCallback(
    (fieldName: string, nextType: string) => {
      setFieldErrors((current) => {
        if (!Object.prototype.hasOwnProperty.call(current, fieldName)) return current;
        const { [fieldName]: _cleared, ...remaining } = current;
        return remaining;
      });
      const savedType = data?.field_mapping.find(({ name }) => name === fieldName)?.type;
      const baseType =
        preview?.field_mapping.find(({ name }) => name === fieldName)?.type ?? savedType;
      // Unsynced pipeline text can still hold a processor for this field, so keep the revert
      // explicit until a preview rebuilds the processors.
      const isSynced = pipelineText === syncedTextRef.current;
      setPendingTypes((current) => {
        if (isSynced && nextType === savedType && baseType === savedType) {
          const { [fieldName]: _removed, ...remaining } = current;
          return remaining;
        }
        return { ...current, [fieldName]: nextType };
      });
    },
    [data, pipelineText, preview]
  );

  const applyFailure = useCallback((response: DataStreamEditsFailure) => {
    setFieldErrors(byName(response.field_errors));
    setPipelineErrors(response.pipeline_errors);
  }, []);

  const applyPreview = useCallback(
    (response: DataStreamEditsResult, sentText: string, sentPipeline: PipelineDefinition) => {
      const text =
        JSON.stringify(response.ingest_pipeline) === JSON.stringify(sentPipeline)
          ? sentText
          : stringifyPipeline(response.ingest_pipeline);
      // Set before the text: these updates aren't batched after an await, and the baseline sync
      // effect would replace a changed text while there's no preview.
      setPreview(response);
      syncedTextRef.current = text;
      setPipelineText(text);
      setPendingTypes(getPendingFromPreview(response, savedOverrides));
      setFieldErrors({});
      setDroppedFieldTypes(response.dropped_field_types);
      setCheckedRemovedFields(undefined);
      hasCheckResultsRef.current = false;
    },
    [savedOverrides]
  );

  /**
   * Previews the pipeline text on the server and shows its errors and removed approved fields,
   * without changing the draft. Only the latest check's result is used.
   */
  const checkPipeline = useCallback(
    async (text: string) => {
      if (!data || !baseVersion) return;
      if (text === syncedTextRef.current) {
        if (!hasCheckResultsRef.current) return;
        hasCheckResultsRef.current = false;
        setFieldErrors({});
        setPipelineErrors(undefined);
        setCheckedRemovedFields(undefined);
        return;
      }
      let parsed: PipelineDefinition;
      try {
        parsed = parsePipeline(text);
      } catch (error) {
        setPipelineError(i18n.EDIT_PIPELINE_FLYOUT.invalidJsonError((error as Error).message));
        return;
      }

      checkIdRef.current += 1;
      const checkId = checkIdRef.current;
      checkAbortRef.current?.abort();
      const abortController = new AbortController();
      checkAbortRef.current = abortController;
      setIsChecking(true);
      try {
        const response = await applyDataStreamEditsMutation.mutateAsync({
          integrationId,
          dataStreamId,
          ingestPipeline: text,
          changes: toChanges(foldPipelineEdits(parsed)),
          version: baseVersion,
          dryRun: true,
          abortSignal: abortController.signal,
        });
        if (checkId !== checkIdRef.current) return;
        hasCheckResultsRef.current = true;
        if (response.status === 'failure') {
          applyFailure(response);
          setCheckedRemovedFields(EMPTY_NAMES);
        } else {
          setFieldErrors({});
          setPipelineErrors(undefined);
          setCheckedRemovedFields(response.removed_approved_fields);
        }
      } catch (error) {
        if (checkId === checkIdRef.current) setPipelineError((error as Error).message);
      } finally {
        if (checkId === checkIdRef.current) setIsChecking(false);
      }
    },
    [
      applyDataStreamEditsMutation,
      applyFailure,
      baseVersion,
      data,
      dataStreamId,
      foldPipelineEdits,
      integrationId,
    ]
  );

  /** Rebuilds the generated processors in the pipeline text from the staged field types. */
  const syncToPipeline = useCallback(() => {
    if (!isEditable) return;
    let parsed: PipelineDefinition;
    try {
      parsed = parsePipeline(pipelineText);
    } catch {
      return;
    }
    const rebuilt = syncFieldTypeProcessors(parsed, getDraftEdits(pendingTypes), draftDocuments, {
      keepUnchanged: true,
    });
    const text =
      JSON.stringify(rebuilt) === JSON.stringify(parsed)
        ? pipelineText
        : stringifyPipeline(rebuilt);
    syncedTextRef.current = text;
    setPipelineText(text);
  }, [draftDocuments, getDraftEdits, isEditable, pendingTypes, pipelineText]);

  /**
   * Previews pipeline edits on the server. Resolves to true when the Table tab can be shown, which
   * includes a failed preview whose field type errors can be fixed there.
   */
  const syncToTable = useCallback(async (): Promise<boolean> => {
    if (!isEditable || !data || !baseVersion) return true;
    cancelCheck();
    let parsed: PipelineDefinition;
    try {
      parsed = parsePipeline(pipelineText);
    } catch (error) {
      setPipelineError(i18n.EDIT_PIPELINE_FLYOUT.invalidJsonError((error as Error).message));
      return false;
    }
    if (pipelineText === syncedTextRef.current) return true;

    const pending = foldPipelineEdits(parsed);
    setIsSyncing(true);
    setPipelineError(null);
    setPipelineErrors(undefined);
    try {
      const response = await applyDataStreamEditsMutation.mutateAsync({
        integrationId,
        dataStreamId,
        ingestPipeline: pipelineText,
        changes: toChanges(pending),
        version: baseVersion,
        dryRun: true,
      });
      if (response.status === 'failure') {
        setPendingTypes(pending);
        applyFailure(response);
        return isFixableInTable(response, fieldMappings, isDataStreamApproved);
      }
      applyPreview(response, pipelineText, parsed);
      return true;
    } catch (error) {
      setPipelineError((error as Error).message);
      return false;
    } finally {
      setIsSyncing(false);
    }
  }, [
    applyDataStreamEditsMutation,
    applyFailure,
    applyPreview,
    baseVersion,
    cancelCheck,
    data,
    dataStreamId,
    fieldMappings,
    foldPipelineEdits,
    integrationId,
    isDataStreamApproved,
    isEditable,
    pipelineText,
  ]);

  /**
   * Resolves to true when the edits were saved. A save that stops producing approved fields is
   * held in `pendingBreakingChanges` until it's resent with `acknowledgeBreakingChanges`.
   */
  const save = useCallback(
    async (isPipelineTab: boolean, acknowledgeBreakingChanges = false): Promise<boolean> => {
      if (!data || !baseVersion) return false;
      cancelCheck();
      let pending = pendingTypes;
      if (isPipelineTab) {
        let parsed: PipelineDefinition;
        try {
          parsed = parsePipeline(pipelineText);
        } catch (error) {
          setPipelineError(i18n.EDIT_PIPELINE_FLYOUT.invalidJsonError((error as Error).message));
          return false;
        }
        if (pipelineText !== syncedTextRef.current) pending = foldPipelineEdits(parsed);
      }

      setIsSaving(true);
      setPipelineError(null);
      setPipelineErrors(undefined);
      try {
        const response = await applyDataStreamEditsMutation.mutateAsync({
          integrationId,
          dataStreamId,
          ingestPipeline: pipelineText,
          changes: toChanges(pending),
          version: baseVersion,
          dryRun: false,
          acknowledgeBreakingChanges,
          sessionId,
        });
        if (response.status === 'failure') {
          setPendingTypes(pending);
          applyFailure(response);
          setPendingBreakingChanges(response.removed_approved_fields ?? []);
          return false;
        }
        const handEditedBaseline = toHandEditedText(baselineText);
        const handEditedText = toHandEditedText(pipelineText);
        if (handEditedText !== handEditedBaseline) {
          reportPipelineEdited({
            integrationId,
            dataStreamId,
            ...diffPipelineLines(handEditedBaseline, handEditedText),
          });
        }
        clearDraft(pipelineText);
        setDraftVersion(response.version);
        return true;
      } catch (error) {
        setPipelineError((error as Error).message);
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [
      applyDataStreamEditsMutation,
      applyFailure,
      baseVersion,
      baselineText,
      cancelCheck,
      clearDraft,
      data,
      dataStreamId,
      foldPipelineEdits,
      integrationId,
      pendingTypes,
      pipelineText,
      reportPipelineEdited,
      sessionId,
    ]
  );

  const reset = useCallback(() => clearDraft(baselineText), [baselineText, clearDraft]);

  const cancelBreakingChanges = useCallback(() => setPendingBreakingChanges([]), []);

  const updatePipelineText = useCallback(
    (value: string) => {
      setPipelineText(value);
      setPipelineError(null);
      cancelCheck();
      if (!isEditable) return;
      checkTimerRef.current = setTimeout(() => checkPipeline(value), LIVE_CHECK_DELAY_MS);
    },
    [cancelCheck, checkPipeline, isEditable]
  );

  return {
    fieldMappings,
    savedFieldMappings: data?.field_mapping,
    fieldTypeOverrides,
    approvedFieldTypes: data?.approved_field_types,
    isDataStreamApproved,
    documents,
    pendingTypes,
    fieldErrors,
    pipelineErrors,
    pipelineError,
    droppedFieldTypes,
    removedApprovedFields: checkedRemovedFields ?? preview?.removed_approved_fields ?? EMPTY_NAMES,
    pendingBreakingChanges,
    cancelBreakingChanges,
    pipelineText,
    setPipelineText: updatePipelineText,
    isDirty,
    isChecking,
    isSyncing,
    isSaving,
    stageType,
    syncToPipeline,
    syncToTable,
    save,
    reset,
  };
};
