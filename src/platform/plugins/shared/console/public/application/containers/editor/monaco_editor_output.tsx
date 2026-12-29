/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CSSProperties, FunctionComponent } from 'react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CodeEditor } from '@kbn/code-editor';
import { css as cssClassName } from '@emotion/css';
import { css } from '@emotion/react';
import { VectorTile } from '@mapbox/vector-tile';
import Protobuf from 'pbf';
import { i18n } from '@kbn/i18n';
import {
  EuiScreenReaderOnly,
  EuiFlexGroup,
  EuiFlexItem,
  EuiButtonIcon,
  EuiToolTip,
  useEuiTheme,
  transparentize,
} from '@elastic/eui';
import type { monaco } from '@kbn/monaco';
import { CONSOLE_OUTPUT_THEME_ID, CONSOLE_OUTPUT_LANG_ID } from '@kbn/monaco';
import {
  getStatusCodeDecorations,
  isJSONContentType,
  isMapboxVectorTile,
  safeExpandLiteralStrings,
  languageForContentType,
  convertMapboxVectorTileToJson,
} from './utils';
import {
  useEditorReadContext,
  useRequestReadContext,
  useServicesContext,
  useOutputFilterReadContext,
} from '../../contexts';
import { applyResponseFilter, isFilterableStatusCode } from '../../lib/apply_response_filter';
import { copyTextToClipboard } from '../../lib/copy_text_to_clipboard';
import { EDITOR_LINE_HEIGHT_RATIO } from '../../../services';
import { MonacoEditorOutputActionsProvider } from './monaco_editor_output_actions_provider';
import { useResizeCheckerUtils } from './hooks';
import { useActionStyles, useHighlightedLinesClassName } from './styles';
import type { StatusCodeClassNames } from './types';

interface ResponseOutput {
  /** The text displayed in the editor */
  display: string;
  /** The same content as JSON, i.e. without literal strings expanded to triple quotes */
  jsonText?: string;
}

/** Responses start with comment lines, e.g. a batch header and `#!` warnings. Not part of the body. */
const stripLeadingComments = (text: string) => text.replace(/^(?:#[^\n]*\n)+/, '').trim();

const useStyles = () => {
  const { euiTheme } = useEuiTheme();
  const { actions } = useActionStyles();

  return {
    outputActions: css`
      ${actions}

      // For IE11
      min-width: ${euiTheme.size.l};
    `,
  };
};

const useStatusCodeClassNames = (): StatusCodeClassNames => {
  const { euiTheme } = useEuiTheme();

  return useMemo(
    () => ({
      monacoStatusCodeLinePrimary: cssClassName`
        background-color: ${transparentize(euiTheme.colors.primary, 0.1)};
      `,
      monacoStatusCodeLineNumberPrimary: cssClassName`
        background-color: ${transparentize(euiTheme.colors.primary, 0.5)};
      `,
      monacoStatusCodeLineSuccess: cssClassName`
        background-color: ${transparentize(euiTheme.colors.success, 0.1)};
      `,
      monacoStatusCodeLineNumberSuccess: cssClassName`
        background-color: ${transparentize(euiTheme.colors.success, 0.5)};
      `,
      monacoStatusCodeLineDefault: cssClassName`
        background-color: ${transparentize(euiTheme.colors.lightShade, 0.1)};
      `,
      monacoStatusCodeLineNumberDefault: cssClassName`
        background-color: ${transparentize(euiTheme.colors.lightShade, 0.5)};
      `,
      monacoStatusCodeLineWarning: cssClassName`
        background-color: ${transparentize(euiTheme.colors.warning, 0.1)};
      `,
      monacoStatusCodeLineNumberWarning: cssClassName`
        background-color: ${transparentize(euiTheme.colors.warning, 0.5)};
      `,
      monacoStatusCodeLineDanger: cssClassName`
        background-color: ${transparentize(euiTheme.colors.danger, 0.1)};
      `,
      monacoStatusCodeLineNumberDanger: cssClassName`
        background-color: ${transparentize(euiTheme.colors.danger, 0.5)};
      `,
    }),
    [
      euiTheme.colors.primary,
      euiTheme.colors.success,
      euiTheme.colors.lightShade,
      euiTheme.colors.warning,
      euiTheme.colors.danger,
    ]
  );
};

export const MonacoEditorOutput: FunctionComponent = () => {
  const context = useServicesContext();
  const {
    services: { notifications },
  } = context;
  const { settings: readOnlySettings } = useEditorReadContext();
  const {
    lastResult: { data },
  } = useRequestReadContext();
  const [value, setValue] = useState('');
  const [responseOutputs, setResponseOutputs] = useState<ResponseOutput[]>([]);
  const [mode, setMode] = useState('text');
  const divRef = useRef<HTMLDivElement | null>(null);
  const { setupResizeChecker, destroyResizeChecker } = useResizeCheckerUtils();
  const monacoEditorOutputStyles = useStyles();
  const statusCodeClassNames = useStatusCodeClassNames();
  const highlightedLinesClassName = useHighlightedLinesClassName();
  const lineDecorations = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);

  const filterState = useOutputFilterReadContext();
  const actionsProvider = useRef<MonacoEditorOutputActionsProvider | null>(null);
  const [editorActionsCss, setEditorActionsCss] = useState<CSSProperties>({});

  const editorDidMountCallback = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor) => {
      const provider = new MonacoEditorOutputActionsProvider(
        editor,
        setEditorActionsCss,
        highlightedLinesClassName
      );
      actionsProvider.current = provider;

      setupResizeChecker(divRef.current!, editor);
      lineDecorations.current = editor.createDecorationsCollection();
    },
    [highlightedLinesClassName, setupResizeChecker]
  );

  const editorWillUnmountCallback = useCallback(() => {
    destroyResizeChecker();
  }, [destroyResizeChecker]);

  useEffect(() => {
    // Clean up any existing line decorations
    lineDecorations.current?.clear();
    if (data) {
      const isMultipleRequest = data.length > 1;
      setMode(
        isMultipleRequest
          ? CONSOLE_OUTPUT_LANG_ID
          : languageForContentType(data[0].response.contentType)
      );
      const outputs = data.map((result): ResponseOutput => {
        const { value: newValue, contentType } = result.response;

        if (readOnlySettings.tripleQuotes && isJSONContentType(contentType)) {
          return {
            display: safeExpandLiteralStrings(newValue as string),
            // The response as is, i.e. without the display-only triple quotes
            jsonText: typeof newValue === 'string' ? newValue : undefined,
          };
        }
        if (isMapboxVectorTile(contentType)) {
          const vectorTile = new VectorTile(new Protobuf(newValue as ArrayBuffer));
          const vectorTileJson = convertMapboxVectorTileToJson(vectorTile) as string;
          return { display: safeExpandLiteralStrings(vectorTileJson), jsonText: vectorTileJson };
        }
        return { display: newValue as string };
      });
      setResponseOutputs(outputs);
      setValue(outputs.map(({ display }) => display).join('\n'));
      if (isMultipleRequest) {
        // If there are multiple responses, add decorations for their status codes
        const decorations = getStatusCodeDecorations(data, statusCodeClassNames);
        lineDecorations.current?.set(decorations);
        // Highlight first line of the output editor
        actionsProvider.current?.selectFirstLine();
      }
    } else {
      setValue('');
      setResponseOutputs([]);
    }
  }, [readOnlySettings, data, value, statusCodeClassNames]);

  const { displayValue, copyTargets } = useMemo(() => {
    const statusCode = data?.length === 1 ? data[0].response.statusCode : undefined;
    const isFiltered = Boolean(
      data &&
      statusCode !== undefined &&
      isFilterableStatusCode(statusCode) &&
      filterState.expression
    );
    const filter = (text: string) =>
      applyResponseFilter({ text, contentType: data![0].response.contentType, state: filterState });

    const filteredValue = isFiltered ? filter(value) : value;
    // The copied text must follow the display: only filter it if the filter was applied to the
    // displayed text. E.g. a jq filter can't parse the triple-quoted display and leaves it as is.
    const isFilterApplied = isFiltered && filteredValue !== value;

    // For each response, the first line it is displayed on and the JSON-safe text to copy for it
    let startLine = 1;
    const targets = responseOutputs.map(({ display, jsonText }) => {
      const target = {
        startLine,
        text:
          jsonText === undefined
            ? undefined
            : stripLeadingComments(isFilterApplied ? filter(jsonText) : jsonText),
      };
      startLine += display.split('\n').length;
      return target;
    });

    return {
      displayValue: filteredValue,
      copyTargets: targets,
    };
  }, [value, data, filterState, responseOutputs]);

  const copyOutputCallback = useCallback(async () => {
    try {
      // Triple-quoted strings are only a display format and are not valid JSON, and turning them
      // back into JSON strings is lossy. Copy the JSON-safe text kept for the response instead.
      // The selected responses are mapped to the results by the line they start on, since not
      // every result is parsed as a response by the editor (e.g. text responses).
      const copied = new Set<number>();
      const selectedText = await actionsProvider.current?.getParsedOutput((startLineNumber) => {
        const index = copyTargets.findLastIndex(({ startLine }) => startLine <= startLineNumber);
        if (index < 0 || copied.has(index)) {
          return undefined;
        }
        copied.add(index);
        return copyTargets[index].text;
      });

      if (selectedText === undefined || !(await copyTextToClipboard(selectedText))) {
        throw new Error('Could not copy to clipboard!');
      }

      notifications.toasts.addSuccess({
        title: i18n.translate('console.outputPanel.copyOutputToast', {
          defaultMessage: 'Selected output copied to clipboard',
        }),
      });
    } catch (e) {
      notifications.toasts.addDanger({
        title: i18n.translate('console.outputPanel.copyOutputToastFailedMessage', {
          defaultMessage: 'Could not copy selected output to clipboard',
        }),
      });
    } finally {
      // Clear the highlight and hide the actions once the copy attempt completes,
      // mirroring the pre-existing visual feedback (the selection used to disappear
      // via the editor blur that the mousedown handler above now prevents).
      actionsProvider.current?.resetOutputActions();
    }
  }, [notifications.toasts, copyTargets]);

  return (
    <div
      css={css`
        width: 100%;
        height: 100%;
      `}
      ref={divRef}
    >
      <EuiFlexGroup
        css={monacoEditorOutputStyles.outputActions}
        responsive={false}
        style={editorActionsCss}
        justifyContent="center"
        alignItems="center"
        // Keep the output editor focused while the actions are clicked. Without this,
        // pressing the copy button blurs the editor, whose blur handler hides the
        // actions 100ms later -- faster than a typical human click is released -- so
        // the mouseup lands on a hidden element and the click never fires.
        // See https://github.com/elastic/kibana/issues/266698.
        onMouseDown={(e) => e.preventDefault()}
      >
        <EuiFlexItem grow={false}>
          <EuiToolTip
            content={i18n.translate('console.outputPanel.copyOutputButtonTooltipContent', {
              defaultMessage: 'Click to copy to clipboard',
            })}
          >
            <EuiButtonIcon
              iconType="copy"
              onClick={copyOutputCallback}
              data-test-subj="copyOutputButton"
              aria-label={i18n.translate('console.outputPanel.copyOutputButtonTooltipAriaLabel', {
                defaultMessage: 'Click to copy to clipboard',
              })}
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiScreenReaderOnly>
        <label htmlFor={'ConAppOutputTextarea'}>
          {i18n.translate('console.monaco.outputTextarea', {
            defaultMessage: 'Dev Tools Console output',
          })}
        </label>
      </EuiScreenReaderOnly>
      <CodeEditor
        dataTestSubj={'consoleMonacoOutput'}
        languageId={mode}
        value={displayValue}
        fullWidth={true}
        editorDidMount={editorDidMountCallback}
        editorWillUnmount={editorWillUnmountCallback}
        enableFindAction={true}
        enableCustomContextMenu={true}
        options={{
          readOnly: true,
          fontSize: readOnlySettings.fontSize,
          lineHeight: EDITOR_LINE_HEIGHT_RATIO,
          wordWrap: readOnlySettings.wrapMode === true ? 'on' : 'off',
          theme: CONSOLE_OUTPUT_THEME_ID,
          automaticLayout: true,
        }}
      />
    </div>
  );
};
