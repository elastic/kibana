/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import { isMap, isScalar, parseDocument } from 'yaml';
import { monaco } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { getServiceAccountLabel } from '@kbn/security-plugin/public';
import type {
  ServiceAccountDirectory,
  WorkflowServiceAccount,
} from '../../../../entities/service_accounts';
import { useServiceAccountDirectory } from '../../../../entities/service_accounts';

interface ServiceAccountReference {
  id: string;
  range: monaco.IRange;
}

const getReference = (model: monaco.editor.ITextModel): ServiceAccountReference | null => {
  const document = parseDocument(model.getValue());
  const value = document.getIn(['settings', 'run_as'], true);
  if (!isScalar(value)) return null;
  if (value.value === null || value.value === '') {
    // An empty block scalar leaves no inline spot for the placeholder.
    if (value.type === 'BLOCK_LITERAL' || value.type === 'BLOCK_FOLDED') return null;
    const settings = document.getIn(['settings'], true);
    if (!isMap(settings)) return null;
    const key = settings.items.find(
      (pair) => isScalar(pair.key) && pair.key.value === 'run_as'
    )?.key;
    if (!isScalar(key) || !key.range) return null;
    const end = model.getPositionAt(key.range[1]);
    const separator = model
      .getLineContent(end.lineNumber)
      .slice(end.column - 1)
      .match(/^:[ \t]*/);
    if (!separator) return null;
    const column = end.column + separator[0].length;
    return {
      id: '',
      range: {
        startLineNumber: end.lineNumber,
        endLineNumber: end.lineNumber,
        startColumn: column,
        endColumn: column,
      },
    };
  }
  if (typeof value.value !== 'string' || !value.range) return null;
  const start = model.getPositionAt(value.range[0]);
  const end = model.getPositionAt(value.range[1]);
  return {
    id: value.value,
    range: {
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: end.lineNumber,
      endColumn: end.column,
    },
  };
};

/**
 * The most characters of a name the inline badge shows. A full name can run to 100 characters, and
 * the badge is one block of text, so a longer one wraps across the editor lines. The hover shows
 * the whole name.
 */
export const MAX_BADGE_LABEL_LENGTH = 32;

export const toBadgeLabel = (account: WorkflowServiceAccount): string => {
  const characters = Array.from(getServiceAccountLabel(account).replace(/[\r\n\t]/g, ' '));
  return characters.length > MAX_BADGE_LABEL_LENGTH
    ? `${characters.slice(0, MAX_BADGE_LABEL_LENGTH - 1).join('')}…`
    : characters.join('');
};

const createDecoration = (
  reference: ServiceAccountReference,
  account: WorkflowServiceAccount
): monaco.editor.IModelDeltaDecoration => {
  const available = account.enabled && account.assumable;
  return {
    range: reference.range,
    options: {
      stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      before: {
        content: `${available ? '✓' : '○'} ${toBadgeLabel(account)}`,
        cursorStops: monaco.editor.InjectedTextCursorStops.None,
        inlineClassName: available
          ? 'service-account-name-badge'
          : 'service-account-name-badge-unavailable',
      },
    },
  };
};

/** Keeps the resolved-account badge separate from the YAML and ignores stale lookups. */
export const registerServiceAccountDecorations = (
  editor: monaco.editor.IStandaloneCodeEditor,
  directory: ServiceAccountDirectory
): monaco.IDisposable => {
  const decorations = editor.createDecorationsCollection();
  let revision = 0;
  let requestedId: string | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  const update = async (): Promise<void> => {
    const currentRevision = ++revision;
    const model = editor.getModel();
    const reference = model && directory.isEnabled() ? getReference(model) : null;
    if (reference?.id !== requestedId || !reference) decorations.clear();
    requestedId = reference?.id;
    if (!model || !reference) return;
    if (!reference.id) {
      decorations.set(
        editor.getOption(monaco.editor.EditorOption.readOnly)
          ? []
          : [
              {
                range: reference.range,
                options: {
                  showIfCollapsed: true,
                  stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
                  before: {
                    content: i18n.translate('workflows.editor.selectServiceAccountPlaceholder', {
                      defaultMessage: 'Select service account',
                    }),
                    cursorStops: monaco.editor.InjectedTextCursorStops.None,
                    inlineClassName: 'service-account-placeholder',
                  },
                },
              },
            ]
      );
      return;
    }
    const version = model.getVersionId();
    const account = await directory.get(reference.id);
    if (
      currentRevision !== revision ||
      editor.getModel() !== model ||
      model.getVersionId() !== version
    )
      return;
    decorations.set(account ? [createDecoration(reference, account)] : []);
  };

  const scheduleUpdate = (): void => {
    revision++;
    clearTimeout(timeout);
    timeout = setTimeout(() => void update(), 150);
  };
  const configurationSubscription = editor.onDidChangeConfiguration(scheduleUpdate);
  const contentSubscription = editor.onDidChangeModelContent(scheduleUpdate);
  const modelSubscription = editor.onDidChangeModel(() => {
    decorations.clear();
    requestedId = undefined;
    scheduleUpdate();
  });
  void update();

  return {
    dispose: () => {
      revision++;
      clearTimeout(timeout);
      configurationSubscription.dispose();
      contentSubscription.dispose();
      modelSubscription.dispose();
      decorations.clear();
    },
  };
};

export const useServiceAccountDecorations = ({
  editor,
  isEditorMounted,
}: {
  editor: monaco.editor.IStandaloneCodeEditor | null;
  isEditorMounted: boolean;
}): void => {
  const directory = useServiceAccountDirectory();
  useEffect(() => {
    if (!editor || !isEditorMounted) return;
    const registration = registerServiceAccountDecorations(editor, directory);
    return () => registration.dispose();
  }, [editor, isEditorMounted, directory]);
};
