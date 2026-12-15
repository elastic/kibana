/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApplyDataStreamEditsResponse,
  DataStreamEditsFailure,
  DataStreamEditsResult,
  DataStreamResults,
  FieldTypeChange,
  FieldTypeEdit,
  FieldTypeError,
  FieldTypeOverride,
  PipelineDefinition,
  PipelineErrors,
} from '../../../../../common';
import {
  getConvertType,
  getGeneratedConvertTypes,
  readBackFieldTypeProcessors,
  syncFieldTypeProcessors,
} from '../../../../../common';
import { useApplyDataStreamEdits } from '../../../../common';
import { useTelemetry } from '../../../telemetry_context';
import * as i18n from './translations';
import { diffPipelineLines } from './utils';
import type { PendingTypes } from './data_stream_draft_utils';
import {
  byName,
  getPendingFromPreview,
  isFixableInTable,
  parsePipeline,
  stringifyPipeline,
  toChanges,
  toHandEditedText,
  unwrapDocuments,
} from './data_stream_draft_utils';
import type { BeginCheck } from './use_pipeline_check';
import { usePipelineCheck } from './use_pipeline_check';

interface UseDataStreamDraftParams {
  integrationId: string;
  dataStreamId: string;
  data: DataStreamResults | undefined;
  isEditable: boolean;
}

interface EditsRequest {
  text: string;
  changes: FieldTypeChange[];
  version: string;
  dryRun: boolean;
  acknowledgeBreakingChanges?: boolean;
  abortSignal?: AbortSignal;
  sessionId?: string;
}

const EMPTY_DOCUMENTS: Array<Record<string, unknown>> = [];
const EMPTY_OVERRIDES: FieldTypeOverride[] = [];
const EMPTY_PENDING: PendingTypes = {};
const EMPTY_NAMES: string[] = [];

/** The saved data, with what the latest successful preview changed. */
/** The convert type of each generated processor in the pipeline text, by field name. */
const readGeneratedConvertTypes = (text: string): Map<string, string> => {
  try {
    return getGeneratedConvertTypes(parsePipeline(text));
  } catch {
    return new Map();
  }
};

const getDraftData = (
  data: DataStreamResults | undefined,
  preview: DataStreamEditsResult | undefined
) => ({
  isDataStreamApproved: data?.data_stream_approved ?? false,
  savedOverrides: data?.field_type_overrides ?? EMPTY_OVERRIDES,
  fieldMappings: preview?.field_mapping ?? data?.field_mapping,
  fieldTypeOverrides: preview?.field_type_overrides ?? data?.field_type_overrides,
  documents: preview?.results ?? data?.results ?? EMPTY_DOCUMENTS,
});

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
  const {
    applyDataStreamEditsMutation: { mutateAsync: applyDataStreamEdits },
  } = useApplyDataStreamEdits();
  const { sessionId, reportPipelineEdited } = useTelemetry();
  const [preview, setPreview] = useState<DataStreamEditsResult>();
  const [pendingTypes, setPendingTypes] = useState<PendingTypes>(EMPTY_PENDING);
  const [fieldErrors, setFieldErrors] = useState<Record<string, FieldTypeError>>({});
  // The types sent with the request that returned `fieldErrors`, so messages name the type that
  // failed even when it wasn't staged.
  const [fieldErrorTypes, setFieldErrorTypes] = useState<PendingTypes>(EMPTY_PENDING);
  const [pipelineErrors, setPipelineErrors] = useState<PipelineErrors>();
  // A request or JSON error, as opposed to `pipelineErrors`, which lists samples that fail.
  const [requestError, setRequestError] = useState<string | null>(null);
  const [droppedFieldTypes, setDroppedFieldTypes] = useState<string[]>([]);
  const [pendingBreakingChanges, setPendingBreakingChanges] = useState<string[]>([]);
  const [checkedRemovedFields, setCheckedRemovedFields] = useState<string[]>();
  const [pipelineText, setPipelineText] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [draftVersion, setDraftVersion] = useState<string>();
  const syncedTextRef = useRef('');
  // The saved pipeline text the draft started from.
  const loadedTextRef = useRef('');
  const hasCheckResultsRef = useRef(false);

  const { isDataStreamApproved, savedOverrides, fieldMappings, fieldTypeOverrides, documents } =
    getDraftData(data, preview);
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

  /**
   * Whether staging the saved type for a field can be dropped instead of sent as a revert. That's
   * only when the synced text has exactly the generated processor the saved type needs, or none
   * when it needs none: the server reads a missing or different processor back as a type change.
   */
  const isPlainRevert = useCallback(
    (fieldName: string, type: string, convertTypes: Map<string, string>): boolean => {
      const savedType = data?.field_mapping.find(({ name }) => name === fieldName)?.type;
      if (type !== savedType) return false;
      const savedOverride = savedOverrides.find(({ name }) => name === fieldName);
      // A preview only matches the saved field when it reaches the same type the same way. If the
      // pipeline now infers another type, the saved type is an override that has to be sent.
      if (preview) {
        const previewType = preview.field_mapping.find(({ name }) => name === fieldName)?.type;
        const previewOverride = preview.field_type_overrides.find(({ name }) => name === fieldName);
        if (
          previewType !== savedType ||
          previewOverride?.original_type !== savedOverride?.original_type
        ) {
          return false;
        }
      }
      const savedConvertType =
        savedOverride && getConvertType(savedOverride.original_type, savedOverride.type);
      return convertTypes.get(fieldName) === savedConvertType;
    },
    [data, preview, savedOverrides]
  );

  const stageType = useCallback(
    (fieldName: string, nextType: string) => {
      setFieldErrors((current) => {
        if (!Object.prototype.hasOwnProperty.call(current, fieldName)) return current;
        const { [fieldName]: _cleared, ...remaining } = current;
        return remaining;
      });
      // Unsynced text can still hold a processor that a preview hasn't rebuilt yet.
      const isDropped =
        pipelineText === syncedTextRef.current &&
        isPlainRevert(fieldName, nextType, readGeneratedConvertTypes(pipelineText));
      setPendingTypes((current) => {
        if (isDropped) {
          const { [fieldName]: _removed, ...remaining } = current;
          return remaining;
        }
        return { ...current, [fieldName]: nextType };
      });
    },
    [isPlainRevert, pipelineText]
  );

  /** Sends the pipeline text and type changes, as a preview or a save. */
  const requestEdits = useCallback(
    ({
      text,
      changes,
      version,
      dryRun,
      acknowledgeBreakingChanges,
      abortSignal,
      sessionId: requestSessionId,
    }: EditsRequest): Promise<ApplyDataStreamEditsResponse> =>
      applyDataStreamEdits({
        integrationId,
        dataStreamId,
        ingestPipeline: text,
        changes,
        version,
        dryRun,
        ...(acknowledgeBreakingChanges !== undefined ? { acknowledgeBreakingChanges } : {}),
        ...(abortSignal ? { abortSignal } : {}),
        ...(requestSessionId ? { sessionId: requestSessionId } : {}),
      }),
    [applyDataStreamEdits, dataStreamId, integrationId]
  );

  /** Parses the pipeline text, or shows why it isn't valid JSON. */
  const parseOrShowError = useCallback((text: string): PipelineDefinition | undefined => {
    try {
      return parsePipeline(text);
    } catch (error) {
      setRequestError(i18n.EDIT_PIPELINE_FLYOUT.invalidJsonError((error as Error).message));
      return undefined;
    }
  }, []);

  /**
   * Shows a failed request's errors. Errors from edited pipeline text count as check results, so
   * returning the text to its synced state clears them. Errors from staged types stay.
   */
  const applyFailure = useCallback(
    (response: DataStreamEditsFailure, submittedTypes: PendingTypes, isFromText: boolean) => {
      setFieldErrors(byName(response.field_errors));
      setFieldErrorTypes(submittedTypes);
      setPipelineErrors(response.pipeline_errors);
      hasCheckResultsRef.current = isFromText;
    },
    []
  );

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
   * Clears check results once the text is back in sync. Resolves to false when staged types need
   * checking again, since they may still fail with the restored text.
   */
  const settleSyncedText = useCallback((): boolean => {
    if (!hasCheckResultsRef.current) return true;
    if (Object.keys(pendingTypes).length > 0) return false;
    hasCheckResultsRef.current = false;
    setFieldErrors({});
    setPipelineErrors(undefined);
    setCheckedRemovedFields(undefined);
    return true;
  }, [pendingTypes]);

  /**
   * Previews the pipeline text on the server and shows its errors and removed approved fields,
   * without changing the draft. Only the latest check's result is used.
   */
  const checkPipeline = useCallback(
    async (text: string, begin: BeginCheck) => {
      if (!data || !baseVersion) return;
      if (text === syncedTextRef.current && settleSyncedText()) return;
      const parsed = parseOrShowError(text);
      if (!parsed) return;

      // A check of the synced text only rechecks staged types, so its results stay like theirs.
      const isFromText = text !== syncedTextRef.current;
      const { signal, isCurrent } = begin();
      try {
        const checkedTypes = foldPipelineEdits(parsed);
        const response = await requestEdits({
          text,
          changes: toChanges(checkedTypes),
          version: baseVersion,
          dryRun: true,
          abortSignal: signal,
        });
        if (!isCurrent()) return;
        hasCheckResultsRef.current = isFromText;
        if (response.status === 'failure') {
          applyFailure(response, checkedTypes, isFromText);
          setCheckedRemovedFields(EMPTY_NAMES);
        } else {
          setFieldErrors({});
          setPipelineErrors(undefined);
          setCheckedRemovedFields(response.removed_approved_fields);
        }
      } catch (error) {
        if (isCurrent()) setRequestError((error as Error).message);
      }
    },
    [
      applyFailure,
      baseVersion,
      data,
      foldPipelineEdits,
      parseOrShowError,
      requestEdits,
      settleSyncedText,
    ]
  );

  const { isChecking, scheduleCheck, cancelCheck } = usePipelineCheck(checkPipeline);

  const clearDraft = useCallback(
    (text: string) => {
      cancelCheck();
      hasCheckResultsRef.current = false;
      syncedTextRef.current = text;
      loadedTextRef.current = text;
      setPipelineText(text);
      setPreview(undefined);
      setPendingTypes(EMPTY_PENDING);
      setFieldErrors({});
      setFieldErrorTypes(EMPTY_PENDING);
      setPipelineErrors(undefined);
      setRequestError(null);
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

  // A draft with nothing staged follows the saved pipeline, unless the text has hand edits, which
  // are kept. Generated processors left from reverted types are replaced. A draft that a refetch
  // matches is clean again, so it starts over from that pipeline and follows later saves.
  useEffect(() => {
    if (hasPending) return;
    if (pipelineText === baselineText) {
      const isFresh =
        !preview &&
        loadedTextRef.current === baselineText &&
        syncedTextRef.current === baselineText;
      if (!isFresh) clearDraft(baselineText);
      return;
    }
    if (preview || pipelineText !== syncedTextRef.current) return;
    if (toHandEditedText(pipelineText) !== toHandEditedText(loadedTextRef.current)) return;
    loadedTextRef.current = baselineText;
    syncedTextRef.current = baselineText;
    setPipelineText(baselineText);
  }, [baselineText, clearDraft, hasPending, pipelineText, preview]);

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
    // Text that never passed a preview stays unchecked, so the Table previews it.
    if (pipelineText === syncedTextRef.current) syncedTextRef.current = text;
    setPipelineText(text);
    // The rebuild removes the processors that reverts were staged to remove, so they're dropped.
    const staged = Object.entries(pendingTypes);
    const convertTypes = getGeneratedConvertTypes(rebuilt);
    const kept = staged.filter(([name, type]) => !isPlainRevert(name, type, convertTypes));
    if (kept.length < staged.length) setPendingTypes(Object.fromEntries(kept));
  }, [draftDocuments, getDraftEdits, isEditable, isPlainRevert, pendingTypes, pipelineText]);

  /**
   * Previews pipeline edits on the server. Resolves to true when the Table tab can be shown, which
   * includes a failed preview whose field type errors can be fixed there.
   */
  const syncToTable = useCallback(async (): Promise<boolean> => {
    if (!isEditable || !data || !baseVersion) return true;
    cancelCheck();
    const parsed = parseOrShowError(pipelineText);
    if (!parsed) return false;
    // The cancelled check may have been settling undone text, so that's done here instead.
    const isSynced = pipelineText === syncedTextRef.current;
    if (isSynced && settleSyncedText()) return true;

    const pending = foldPipelineEdits(parsed);
    setIsSyncing(true);
    setRequestError(null);
    setPipelineErrors(undefined);
    try {
      const response = await requestEdits({
        text: pipelineText,
        changes: toChanges(pending),
        version: baseVersion,
        dryRun: true,
      });
      if (response.status === 'failure') {
        // Errors the Table can fix stage their types there, so undoing the text keeps them. Other
        // errors keep the pipeline editor open and belong to its text. Once the text is back in
        // sync, the errors are from staged types, which the Table's pickers can always revert.
        const opensTable =
          isSynced || isFixableInTable(response, fieldMappings, isDataStreamApproved);
        if (opensTable) setPendingTypes(pending);
        applyFailure(response, pending, !opensTable);
        return opensTable;
      }
      applyPreview(response, pipelineText, parsed);
      return true;
    } catch (error) {
      setRequestError((error as Error).message);
      return false;
    } finally {
      setIsSyncing(false);
    }
  }, [
    applyFailure,
    applyPreview,
    baseVersion,
    cancelCheck,
    data,
    fieldMappings,
    foldPipelineEdits,
    isDataStreamApproved,
    isEditable,
    parseOrShowError,
    pipelineText,
    requestEdits,
    settleSyncedText,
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
      const isFromText = isPipelineTab && pipelineText !== syncedTextRef.current;
      if (isPipelineTab) {
        const parsed = parseOrShowError(pipelineText);
        if (!parsed) return false;
        if (isFromText) pending = foldPipelineEdits(parsed);
      }

      setIsSaving(true);
      setRequestError(null);
      setPipelineErrors(undefined);
      try {
        const response = await requestEdits({
          text: pipelineText,
          changes: toChanges(pending),
          version: baseVersion,
          dryRun: false,
          acknowledgeBreakingChanges,
          sessionId,
        });
        if (response.status === 'failure') {
          // Types read from the pipeline text aren't staged: the next save reads them again from
          // whatever text is there, so undoing the text also undoes them.
          applyFailure(response, pending, isFromText);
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
        setRequestError((error as Error).message);
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [
      applyFailure,
      baseVersion,
      baselineText,
      cancelCheck,
      clearDraft,
      data,
      dataStreamId,
      foldPipelineEdits,
      integrationId,
      parseOrShowError,
      pendingTypes,
      pipelineText,
      reportPipelineEdited,
      requestEdits,
      sessionId,
    ]
  );

  const reset = useCallback(() => clearDraft(baselineText), [baselineText, clearDraft]);

  const cancelBreakingChanges = useCallback(() => setPendingBreakingChanges([]), []);

  const updatePipelineText = useCallback(
    (value: string) => {
      setPipelineText(value);
      setRequestError(null);
      cancelCheck();
      if (isEditable) scheduleCheck(value);
    },
    [cancelCheck, isEditable, scheduleCheck]
  );

  return {
    fieldMappings,
    savedFieldMappings: data?.field_mapping,
    fieldTypeOverrides,
    isDataStreamApproved,
    documents,
    pendingTypes,
    fieldErrors,
    fieldErrorTypes,
    pipelineErrors,
    requestError,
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
