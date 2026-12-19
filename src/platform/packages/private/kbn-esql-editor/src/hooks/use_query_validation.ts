/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import type { ESQLCallbacks } from '@kbn/esql-types';
import { clearESQLSourceInfoCache } from '@kbn/esql-utils';
import { ESQLLang, monaco, type MonacoMessage } from '@kbn/code-editor';
import type { MemoizedCaches } from './use_memoized_caches';
import { clearSharedSources } from './shared_sources_cache';
import {
  filterDataErrors,
  filterDuplicatedWarnings,
  filterOutWarningsOverlappingWithErrors,
  parseErrors,
  parseWarning,
} from '../editor_messages';
import { createTimedCallbacks } from '../telemetry/timed_callbacks';
import { addQueriesToCache } from '../history_local_storage';
import { reportEsqlError } from '../report_error';
import type { DataErrorsControl } from '../types';

interface ValidationLatencyTracking {
  trackValidationLatencyStart: (code: string) => void;
  trackValidationLatencyEnd: (active: boolean, callbacksDuration: number) => void;
  resetValidationTracking: () => void;
}

const useDebounceWithOptions = (
  fn: Function,
  { skipFirstRender }: { skipFirstRender: boolean } = { skipFirstRender: false },
  ms?: number | undefined,
  deps?: React.DependencyList | undefined
) => {
  const isFirstRender = useRef(true);
  const newDeps = deps || [];

  return useDebounce(
    () => {
      if (skipFirstRender && isFirstRender.current) {
        isFirstRender.current = false;
        return;
      }
      return fn();
    },
    ms,
    newDeps
  );
};

export interface UseQueryValidationParams {
  code: string;
  lastErroredCode: string | undefined;
  editorRef: React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;
  editorModel: React.MutableRefObject<monaco.editor.ITextModel | undefined>;
  esqlCallbacks: ESQLCallbacks;
  serverErrors: Error[] | undefined;
  serverWarning: string | undefined;
  mergeExternalMessages: boolean | undefined;
  dataErrorsControl: DataErrorsControl | undefined;
  isLoading: boolean | undefined;
  isQueryLoading: boolean;
  caches: Pick<MemoizedCaches, 'sourcesByName' | 'fields'>;
  getJoinIndicesCallback: Required<ESQLCallbacks>['getJoinIndices'];
  onQueryUpdate: (value: string) => void;
  pickerProjectRouting: string | undefined;
  latencyTracking: ValidationLatencyTracking;
}

export const VALIDATION_DEBOUNCE_MS = 256;

export const useQueryValidation = ({
  code,
  lastErroredCode,
  editorRef,
  editorModel,
  esqlCallbacks,
  serverErrors,
  serverWarning,
  mergeExternalMessages,
  dataErrorsControl,
  isLoading,
  isQueryLoading,
  caches,
  getJoinIndicesCallback,
  onQueryUpdate,
  pickerProjectRouting,
  latencyTracking,
}: UseQueryValidationParams) => {
  const { trackValidationLatencyStart, trackValidationLatencyEnd, resetValidationTracking } =
    latencyTracking;
  // Initial state from server errors/warnings at mount time.
  // Subsequent updates come from the debounced validation below.
  const [editorMessages, setEditorMessages] = useState<{
    errors: MonacoMessage[];
    warnings: MonacoMessage[];
  }>({
    errors: serverErrors ? parseErrors(serverErrors) : [],
    warnings: serverWarning ? parseWarning(serverWarning) : [],
  });

  const editorMessagesRef = useRef(editorMessages);
  useEffect(() => {
    editorMessagesRef.current = editorMessages;
  }, [editorMessages]);

  const parseMessages = useCallback(
    async (
      options?: { invalidateColumnsCache?: boolean },
      cancellationToken?: monaco.CancellationToken
    ) => {
      if (editorModel.current) {
        const { callbacks: timedCallbacks, getCallbacksDuration } =
          createTimedCallbacks(esqlCallbacks);
        const result = await ESQLLang.validate(
          editorModel.current,
          code,
          timedCallbacks,
          options,
          cancellationToken
        );
        return { ...result, callbacksDuration: getCallbacksDuration() };
      }
      return {
        errors: [],
        warnings: [],
        callbacksDuration: 0,
      };
    },
    [esqlCallbacks, code, editorModel]
  );

  const isFirstCacheEffectRunRef = useRef(true);
  useEffect(() => {
    const isFirstRun = isFirstCacheEffectRunRef.current;
    isFirstCacheEffectRunRef.current = false;

    // On the very first render with no query in flight, skip the parseMessages() call —
    // the debounced validation (skipFirstRender: false) already runs a full parse pass,
    // so a second one here would duplicate every callback (getSources, getColumnsFor, etc.).
    // If a query is already loading at mount we fall through so the entry is still recorded.
    if (isFirstRun && !isQueryLoading && !isLoading) {
      return;
    }

    const setQueryToTheCache = async () => {
      if (editorRef?.current) {
        try {
          const { errors, warnings } = await parseMessages();
          const clientParserStatus = errors?.length
            ? 'error'
            : warnings.length
              ? 'warning'
              : 'success';

          addQueriesToCache({
            queryString: code,
            status: clientParserStatus,
          });
        } catch (error) {
          // Default to warning when parseMessages fails
          addQueriesToCache({
            queryString: code,
            status: 'warning',
          });
        }
      }
    };
    if (isQueryLoading || isLoading) {
      setQueryToTheCache();
    }
  }, [isLoading, isQueryLoading, parseMessages, code, editorRef]);

  const currentCancellationTokenRef = useRef<monaco.CancellationTokenSource | null>(null);

  const cancelDebouncedValidation = useCallback(() => {
    currentCancellationTokenRef.current?.cancel();
    currentCancellationTokenRef.current?.dispose();
    currentCancellationTokenRef.current = null;
  }, []);

  // Cancel ongoing validation when the component unmounts
  useEffect(() => {
    return () => cancelDebouncedValidation();
  }, [cancelDebouncedValidation]);

  const queryValidation = useCallback(
    async ({
      cancellationToken,
      invalidateColumnsCache,
    }: {
      cancellationToken?: monaco.CancellationToken;
      invalidateColumnsCache?: boolean;
    } = {}) => {
      if (!editorModel.current || editorModel.current.isDisposed()) return;
      monaco.editor.setModelMarkers(editorModel.current, 'Unified search', []);
      const {
        warnings: parserWarnings,
        errors: parserErrors,
        callbacksDuration,
      } = await parseMessages(
        {
          invalidateColumnsCache,
        },
        cancellationToken
      );

      let allErrors = parserErrors;
      let allWarnings = parserWarnings;

      // Only merge external messages if the flag is enabled
      if (mergeExternalMessages) {
        const externalErrorsParsedErrors = serverErrors ? parseErrors(serverErrors) : [];
        const externalErrorsParsedWarnings = serverWarning ? parseWarning(serverWarning) : [];

        allErrors = [...parserErrors, ...externalErrorsParsedErrors];
        allWarnings = [...parserWarnings, ...externalErrorsParsedWarnings];
      }

      const underlinedWarnings = allWarnings.filter((warning) => warning.underlinedWarning);
      const nonOverlappingWarnings = filterOutWarningsOverlappingWithErrors(
        allErrors,
        underlinedWarnings
      );

      const underlinedMessages = [...allErrors, ...nonOverlappingWarnings];
      const markers = [];

      if (dataErrorsControl?.enabled === false) {
        markers.push(...filterDataErrors(underlinedMessages));
      } else {
        markers.push(...underlinedMessages);
      }

      const isActive = !cancellationToken || !cancellationToken?.isCancellationRequested;

      trackValidationLatencyEnd(isActive, callbacksDuration);
      performance.mark('esql-validation-complete');

      if (isActive) {
        const uniqueWarnings = filterDuplicatedWarnings(allWarnings);
        setEditorMessages({ errors: allErrors, warnings: uniqueWarnings });
        monaco.editor.setModelMarkers(
          editorModel.current,
          'Unified search',
          // don't show the code in the editor
          // but we need it above
          markers.map((m) => ({ ...m, code: undefined }))
        );
        return;
      }
    },
    [
      parseMessages,
      serverErrors,
      serverWarning,
      dataErrorsControl?.enabled,
      mergeExternalMessages,
      trackValidationLatencyEnd,
      editorModel,
    ]
  );

  const onLookupIndexCreate = useCallback(
    async (resultQuery: string) => {
      // forces refresh
      clearSharedSources();
      caches.sourcesByName.cache.clear?.();
      await esqlCallbacks.getSources?.({ forceRefresh: true });
      if (getJoinIndicesCallback) {
        await getJoinIndicesCallback({ forceRefresh: true });
      }
      onQueryUpdate(resultQuery);
      // Need to force validation, as the query might be unchanged,
      // but the lookup index was created
      await queryValidation();
    },
    [caches.sourcesByName, esqlCallbacks, getJoinIndicesCallback, onQueryUpdate, queryValidation]
  );

  // Re-validate when the project picker selection changes. useObservable causes a re-render
  // (and therefore a memoizedSources cache miss) automatically; this effect handles the
  // explicit re-validation trigger.
  //
  // queryValidationRef keeps the latest queryValidation without being listed as an effect
  // dependency: including queryValidation directly would cause the effect to fire on every
  // code edit (queryValidation's identity changes whenever `code` changes), doubling the
  // validation work and causing performance test timeouts.
  const queryValidationRef = useRef(queryValidation);
  useEffect(() => {
    queryValidationRef.current = queryValidation;
  }, [queryValidation]);

  const isFirstPickerRenderRef = useRef(true);
  useEffect(() => {
    if (isFirstPickerRenderRef.current) {
      isFirstPickerRenderRef.current = false;
      return;
    }
    queryValidationRef.current();
  }, [pickerProjectRouting]);

  // Refresh the fields caches when a new field has been added to the lookup index; the
  // editor's fields cache sits on top of the shared source info cache, so clear both.
  const onNewFieldsAddedToLookupIndex = useCallback(async () => {
    caches.fields.cache.clear?.();
    clearESQLSourceInfoCache();

    await queryValidation({ invalidateColumnsCache: true });
  }, [caches.fields, queryValidation]);

  // Debounced validation (256ms). Only runs when `code` changes. Two paths:
  // 1. If the code hasn't changed since submission and there are server errors/warnings,
  //    show those directly (skip client validation to avoid flickering).
  // 2. Otherwise, run full client-side validation via queryValidation().
  useDebounceWithOptions(
    async () => {
      if (!editorModel.current) return;

      // Cancel ongoing validations if any, and create a cancellation token for the current run
      cancelDebouncedValidation();
      const validationTokenSource = new monaco.CancellationTokenSource();
      currentCancellationTokenRef.current = validationTokenSource;
      const { token: cancellationToken } = validationTokenSource;

      trackValidationLatencyStart(code);
      try {
        if (code === lastErroredCode && (serverErrors || serverWarning)) {
          resetValidationTracking();

          const parsedErrors = parseErrors(serverErrors || []);
          const parsedWarning = serverWarning ? parseWarning(serverWarning) : [];
          setEditorMessages({
            errors: parsedErrors,
            warnings: parsedErrors.length ? [] : parsedWarning,
          });
          monaco.editor.setModelMarkers(
            editorModel.current,
            'Unified search',
            parsedErrors.length ? parsedErrors : []
          );

          return;
        }

        await queryValidation({ cancellationToken });
      } catch (error) {
        reportEsqlError(error, { errorType: 'ValidationDebounced' });
      } finally {
        if (currentCancellationTokenRef.current === validationTokenSource) {
          cancelDebouncedValidation();
        }
      }
    },
    { skipFirstRender: false },
    VALIDATION_DEBOUNCE_MS,
    [serverErrors, serverWarning, code, lastErroredCode]
  );

  return {
    editorMessages,
    editorMessagesRef,
    queryValidation,
    onLookupIndexCreate,
    onNewFieldsAddedToLookupIndex,
  };
};
