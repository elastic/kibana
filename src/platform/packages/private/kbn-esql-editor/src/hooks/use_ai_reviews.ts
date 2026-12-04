/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { monaco } from '@kbn/code-editor';
import type { CoreStart } from '@kbn/core/public';
import { QuerySource } from '@kbn/esql-types';
import { useStableCallback } from '@kbn/react-hooks';
import { useCommentToEsql, useGhostLineHint, useVisorNlToEsql } from '../comment_to_esql';
import type { PreviewPendingRef } from '../comment_to_esql/preview_pending';
import { useEditorAiStyle } from '../editor_ai.styles';
import { useSuggestFix } from '../suggest_fix/use_suggest_fix';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';
import type { ESQLEditorProps } from '../types';
import type { PendingReviewActions } from './use_query_actions';

interface UseAiReviewsParams {
  editorRef: MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;
  editorModel: MutableRefObject<monaco.editor.ITextModel | undefined>;
  http: CoreStart['http'];
  notifications: CoreStart['notifications'];
  isNlToEsqlEnabled: boolean;
  onUpdateAndSubmitQuery: (query: string, source: QuerySource) => void;
  telemetryService: ESQLEditorTelemetryService;
  expandToFitContent: () => void;
  /** True while a generated preview is inserted in the model and must not be saved. */
  previewPendingRef: PreviewPendingRef;
  publishEditedQuery: (query: string) => void;
  dismissAllReviews: () => void;
  /** Filled in here with what accepts, dismisses or cancels whichever review is pending. */
  pendingReviewRef: MutableRefObject<PendingReviewActions>;
  onVisorNlResultReady: ESQLEditorProps['onVisorNlResultReady'];
}

/**
 * The AI flows that insert generated ES|QL as a review the user keeps or undoes: generate from a
 * comment, fix with AI, and the visor natural language search.
 */
export const useAiReviews = ({
  editorRef,
  editorModel,
  http,
  notifications,
  isNlToEsqlEnabled,
  onUpdateAndSubmitQuery,
  telemetryService,
  expandToFitContent,
  previewPendingRef,
  publishEditedQuery,
  dismissAllReviews,
  pendingReviewRef,
  onVisorNlResultReady,
}: UseAiReviewsParams) => {
  // Forward-declared so the comment-to-esql hook can hide an already-visible
  // ghost hint when generation starts; populated by useGhostLineHint.
  const clearGhostHintRef = useRef<() => void>(() => {});

  const editorAiStyle = useEditorAiStyle();

  // Accepting an AI review is the user's own run, so both flows below report it as manual.
  const runAcceptedQuery = useCallback(
    (acceptedQuery: string) => onUpdateAndSubmitQuery(acceptedQuery, QuerySource.MANUAL),
    [onUpdateAndSubmitQuery]
  );

  const {
    generateFromComment,
    isReviewActiveRef,
    isGeneratingRef,
    acceptReview: acceptCommentReview,
    dismissReview: dismissCommentReview,
    cancelGeneration: cancelCommentGeneration,
  } = useCommentToEsql({
    editorRef,
    editorModel,
    http,
    notifications,
    isEnabled: isNlToEsqlEnabled,
    onSubmit: runAcceptedQuery,
    clearGhostHintRef,
    telemetryService,
    onAfterInsert: expandToFitContent,
    previewPendingRef,
    publishQuery: publishEditedQuery,
    dismissAllReviews,
  });

  // A stable function, because the editor's long-lived key binding keeps calling it.
  const generateFromCommentStable = useStableCallback(generateFromComment);

  const { ghostLineHintStyle, setupGhostLineHint } = useGhostLineHint({
    editorRef,
    editorModel,
    isReviewActiveRef,
    isEnabled: isNlToEsqlEnabled,
    isGeneratingRef,
    clearGhostHintRef,
  });

  const { acceptReview: acceptFixReview, dismissReview: dismissFixReview } = useSuggestFix({
    editorRef,
    editorModel,
    http,
    notifications,
    isEnabled: isNlToEsqlEnabled,
    onSubmit: runAcceptedQuery,
    telemetryService,
    onAfterInsert: expandToFitContent,
    previewPendingRef,
    publishQuery: publishEditedQuery,
    dismissAllReviews,
  });

  const visorNlOnSubmit = useCallback(
    (generatedQuery: string) => onUpdateAndSubmitQuery(generatedQuery, QuerySource.QUICK_SEARCH_NL),
    [onUpdateAndSubmitQuery]
  );

  const {
    showVisorReview,
    acceptReview: acceptVisorReview,
    dismissReview: dismissVisorReview,
  } = useVisorNlToEsql({
    editorRef,
    editorModel,
    onSubmit: visorNlOnSubmit,
    onAfterInsert: expandToFitContent,
    telemetryService,
    previewPendingRef,
    publishQuery: publishEditedQuery,
    dismissAllReviews,
  });

  // The first review that reports it was pending wins; accepting submits the query itself.
  pendingReviewRef.current = {
    accept: () => acceptCommentReview() || acceptFixReview() || acceptVisorReview(),
    cancel: cancelCommentGeneration,
    dismiss: () => {
      dismissCommentReview();
      dismissFixReview();
      dismissVisorReview();
    },
  };

  useEffect(() => {
    onVisorNlResultReady?.(showVisorReview);
  }, [showVisorReview, onVisorNlResultReady]);

  return {
    generateFromComment: generateFromCommentStable,
    ghostLineHintStyle,
    setupGhostLineHint,
    editorAiStyle,
    showVisorReview,
  };
};
