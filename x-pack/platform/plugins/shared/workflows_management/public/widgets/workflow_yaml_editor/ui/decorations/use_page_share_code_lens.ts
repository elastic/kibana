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
import { usePageShare } from '../../../../features/share_page';
import { getMonacoRangeFromYamlNode } from '../../lib/utils';

interface PageTriggerLine {
  readonly lineNumber: number;
  readonly pageId: string;
}

const findPageTriggerLine = (
  model: monaco.editor.ITextModel,
  yamlDocument: Document
): PageTriggerLine | undefined => {
  const pageTrigger = getTriggerNodes(yamlDocument).find(
    ({ triggerType }) => triggerType === 'page'
  );
  if (!pageTrigger) return undefined;
  const range = getMonacoRangeFromYamlNode(model, pageTrigger.typePair.value as Node);
  if (!range) return undefined;
  const idNode = pageTrigger.node.get('id', true);
  const pageId = isScalar(idNode) && typeof idNode.value === 'string' ? idNode.value : 'default';
  return { lineNumber: range.startLineNumber, pageId };
};

const getLensTitle = (isSaved: boolean, statusLabel: string | undefined): string => {
  if (!isSaved) {
    return i18n.translate('workflows.yamlEditor.pageShareLensUnsaved', {
      defaultMessage: '$(link) Page settings · save to share',
    });
  }
  return statusLabel
    ? i18n.translate('workflows.yamlEditor.pageShareLensWithStatus', {
        defaultMessage: '$(link) Share page · {status}',
        values: { status: statusLabel },
      })
    : i18n.translate('workflows.yamlEditor.pageShareLens', {
        defaultMessage: '$(link) Share page',
      });
};

/**
 * A CodeLens above the page trigger's `type: page` line. It opens the page trigger settings,
 * where the sharing controls live.
 */
export const usePageShareCodeLens = ({
  editor,
  yamlDocument,
  isActive,
}: {
  readonly editor: monaco.editor.IStandaloneCodeEditor | null;
  readonly yamlDocument: Document | null;
  readonly isActive: boolean;
}): void => {
  const { isEnabled, canShare, savedPageId, status, openShare } = usePageShare();
  const stateRef = useRef({ yamlDocument, isEnabled, canShare, savedPageId, status, openShare });
  stateRef.current = { yamlDocument, isEnabled, canShare, savedPageId, status, openShare };
  const changeEmitterRef = useRef<monaco.Emitter<monaco.languages.CodeLensProvider> | null>(null);

  useEffect(() => {
    if (!editor || !isActive) return;
    // CodeLens runs its command through the global command registry, so register it there, with
    // an id unique to this editor.
    const commandId = `workflows.pageShare.open.${editor.getId()}`;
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
        const line = findPageTriggerLine(model, current.yamlDocument);
        if (!line) return { lenses: [], dispose: () => {} };
        const isSaved = current.savedPageId !== undefined && current.savedPageId === line.pageId;
        // A saved page the user may not share gets no lens.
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
  }, [yamlDocument, isEnabled, canShare, savedPageId, status]);
};
