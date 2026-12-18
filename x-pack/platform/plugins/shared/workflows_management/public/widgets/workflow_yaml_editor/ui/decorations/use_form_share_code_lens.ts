/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import type { Document, Node } from 'yaml';
import { isScalar } from 'yaml';
import { monaco, YAML_LANG_ID } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { getTriggerNodes } from '../../../../../common/lib/yaml';
import { useFormShare } from '../../../../features/share_form';
import { getMonacoRangeFromYamlNode } from '../../lib/utils';

interface FormTriggerLine {
  readonly lineNumber: number;
  readonly formId: string;
}

const findFormTriggerLine = (
  model: monaco.editor.ITextModel,
  yamlDocument: Document
): FormTriggerLine | undefined => {
  const formTrigger = getTriggerNodes(yamlDocument).find(
    ({ triggerType }) => triggerType === 'form'
  );
  if (!formTrigger) return undefined;
  const range = getMonacoRangeFromYamlNode(model, formTrigger.typePair.value as Node);
  if (!range) return undefined;
  const idNode = formTrigger.node.get('id', true);
  const formId = isScalar(idNode) && typeof idNode.value === 'string' ? idNode.value : 'default';
  return { lineNumber: range.startLineNumber, formId };
};

const getLensTitle = (isSaved: boolean, statusLabel: string | undefined): string => {
  if (!isSaved) {
    return i18n.translate('workflows.yamlEditor.formShareLensUnsaved', {
      defaultMessage: '$(link) Form settings · save to share',
    });
  }
  return statusLabel
    ? i18n.translate('workflows.yamlEditor.formShareLensWithStatus', {
        defaultMessage: '$(link) Share form · {status}',
        values: { status: statusLabel },
      })
    : i18n.translate('workflows.yamlEditor.formShareLens', {
        defaultMessage: '$(link) Share form',
      });
};

let commandCount = 0;

/**
 * A CodeLens above the form trigger's `type: form` line. It opens the form trigger settings,
 * where the sharing controls live.
 */
export const useFormShareCodeLens = ({
  editor,
  yamlDocument,
  isActive,
}: {
  readonly editor: monaco.editor.IStandaloneCodeEditor | null;
  readonly yamlDocument: Document | null;
  readonly isActive: boolean;
}): void => {
  const { isEnabled, canShare, savedFormId, status, openShare } = useFormShare();
  const stateRef = useRef({ yamlDocument, isEnabled, canShare, savedFormId, status, openShare });
  stateRef.current = { yamlDocument, isEnabled, canShare, savedFormId, status, openShare };
  const changeEmitterRef = useRef<monaco.Emitter<monaco.languages.CodeLensProvider> | null>(null);

  useEffect(() => {
    if (!editor || !isActive) return;
    // CodeLens runs its command through the global command registry, so register it there, with
    // an id unique to this registration.
    const commandId = `workflows.formShare.open.${++commandCount}`;
    const command = monaco.editor.registerCommand(commandId, () => stateRef.current.openShare());
    const emitter = new monaco.Emitter<monaco.languages.CodeLensProvider>();
    changeEmitterRef.current = emitter;

    const provider: monaco.languages.CodeLensProvider = {
      onDidChange: emitter.event,
      provideCodeLenses: (model) => {
        const current = stateRef.current;
        if (model !== editor.getModel() || !current.yamlDocument || !current.isEnabled) {
          return { lenses: [], dispose: () => {} };
        }
        const line = findFormTriggerLine(model, current.yamlDocument);
        if (!line) return { lenses: [], dispose: () => {} };
        const isSaved = current.savedFormId !== undefined && current.savedFormId === line.formId;
        // A saved form the user may not share gets no lens.
        if (isSaved && !current.canShare) return { lenses: [], dispose: () => {} };
        return {
          lenses: [
            {
              range: new monaco.Range(line.lineNumber, 1, line.lineNumber, 1),
              command: {
                id: commandId,
                title: getLensTitle(isSaved, current.status?.label),
              },
            },
          ],
          dispose: () => {},
        };
      },
    };
    const registration = monaco.languages.registerCodeLensProvider(YAML_LANG_ID, provider);
    return () => {
      registration.dispose();
      command.dispose();
      emitter.dispose();
      changeEmitterRef.current = null;
    };
  }, [editor, isActive]);

  useEffect(() => {
    changeEmitterRef.current?.fire({} as monaco.languages.CodeLensProvider);
  }, [yamlDocument, isEnabled, canShare, savedFormId, status]);
};
