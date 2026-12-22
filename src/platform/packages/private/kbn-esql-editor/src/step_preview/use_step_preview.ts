/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { monaco } from '@kbn/code-editor';
import {
  getStepColumnChanges,
  type StepPreviewHost,
  type StepPreviewTrigger,
} from '@kbn/esql-browser';
import { getQuerySteps } from '@kbn/esql-utils';
import type { Storage } from '@kbn/kibana-utils-browser';
import { useStableCallback } from '@kbn/react-hooks';
import { addPreviewStepAction } from '../custom_editor_commands';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';
import { createPreviewTargetReader } from './preview_target';
import {
  buildPreviewButtonDecoration,
  buildPreviewedStepDecorations,
  PREVIEW_BUTTON_CLASS,
} from './step_preview_decorations';
import { useStepPreviewHint } from './use_step_preview_hint';

export const BUTTON_DELAY_MS = 100;

type Editor = monaco.editor.IStandaloneCodeEditor;

interface UseStepPreviewParams {
  /** Runs and shows the preview, and tells which step is previewed. Without it there are none. */
  host: StepPreviewHost | undefined;
  isEnabled: boolean;
  /** While an AI change waits for a review, the text of the editor is not the query yet. */
  isReviewPendingRef: MutableRefObject<boolean>;
  telemetryService: ESQLEditorTelemetryService;
  storage: Pick<Storage, 'get' | 'set'>;
}

/** Highlights the previewed step while the text is still the query it was previewed from. */
const usePreviewedStepHighlight = (
  editor: Editor | undefined,
  active: StepPreviewHost['active']
) => {
  const query = active?.query;
  const index = active?.index;

  useEffect(() => {
    const model = editor?.getModel();
    if (!editor || !model || query === undefined || index === undefined) {
      return;
    }

    const collection = editor.createDecorationsCollection([]);
    const refresh = () => {
      const text = model.getValue();
      const step = text.trim() === query.trim() ? getQuerySteps(text)[index] : undefined;
      collection.set(
        step
          ? buildPreviewedStepDecorations({
              step,
              text,
              positionAt: (offset) => model.getPositionAt(offset),
            })
          : []
      );
    };
    refresh();

    const contentDisposable = editor.onDidChangeModelContent(refresh);
    return () => {
      contentDisposable.dispose();
      collection.clear();
    };
  }, [editor, query, index]);
};

/**
 * Lets the user preview the rows after the step under the cursor, from a button in the gutter or
 * with a shortcut. Nothing runs until the user asks. Returns the function that attaches it to an
 * editor.
 */
export const useStepPreview = ({
  host,
  isEnabled: isEditorEnabled,
  isReviewPendingRef,
  telemetryService,
  storage,
}: UseStepPreviewParams): ((editor: Editor) => void) => {
  const [editor, setEditor] = useState<Editor>();
  const isEnabled = isEditorEnabled && Boolean(host);

  const readTarget = useMemo(() => createPreviewTargetReader(), []);
  const getTarget = useCallback(
    (currentEditor: Editor) => (isReviewPendingRef.current ? undefined : readTarget(currentEditor)),
    [isReviewPendingRef, readTarget]
  );

  const stopHint = useStepPreviewHint({ editor, isEnabled, getTarget, storage });
  usePreviewedStepHighlight(editor, host?.active);

  const previewStep = useStableCallback((currentEditor: Editor, trigger: StepPreviewTrigger) => {
    const target = getTarget(currentEditor);
    if (!target || !host) {
      return;
    }
    const { query, steps, index } = target;
    stopHint();
    telemetryService.trackStepPreview({
      action: 'opened',
      trigger,
      stepIndex: index,
      stepCount: steps.length,
    });
    host.onPreview({ query, steps, activeIndex: index });
  });

  useEffect(() => {
    if (!editor?.getModel() || !isEnabled) {
      return;
    }

    const button = editor.createDecorationsCollection([]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRefresh = 0;

    const refreshButton = async () => {
      const refresh = ++lastRefresh;
      const target = getTarget(editor);
      if (!target) {
        button.clear();
        return;
      }
      button.set([buildPreviewButtonDecoration(target.lineNumber)]);
      // The columns only complete the tooltip, so the button does not wait for them.
      const changes = await getStepColumnChanges(target.steps, target.index).catch(() => undefined);
      if (changes && refresh === lastRefresh) {
        button.set([buildPreviewButtonDecoration(target.lineNumber, changes)]);
      }
    };
    const scheduleRefresh = () => {
      lastRefresh++;
      clearTimeout(timer);
      timer = setTimeout(refreshButton, BUTTON_DELAY_MS);
    };
    scheduleRefresh();

    const disposables = [
      addPreviewStepAction(editor, () => previewStep(editor, 'shortcut')),
      editor.onDidChangeCursorPosition(scheduleRefresh),
      editor.onDidChangeModelContent(scheduleRefresh),
      editor.onMouseDown(({ target }) => {
        if (target.element?.classList.contains(PREVIEW_BUTTON_CLASS)) {
          previewStep(editor, 'gutter_button');
        }
      }),
    ];

    return () => {
      lastRefresh++;
      clearTimeout(timer);
      button.clear();
      disposables.forEach((disposable) => disposable.dispose());
    };
  }, [editor, isEnabled, getTarget, previewStep]);

  return setEditor;
};
