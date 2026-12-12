/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import { monaco } from '@kbn/code-editor';
import { validateEsqlQuery } from '../../../../common/lib/esql_validation/validate_esql_query';
import { useKibana } from '../../../hooks/use_kibana';
import { useWorkflowEsqlCallbacks } from '../../../widgets/workflow_yaml_editor/lib/esql_validation/use_workflow_esql_callbacks';
import { esqlDiagnosticsToMarkers } from '../lib/esql_query_markers';

const MARKER_OWNER = 'workflow-esql-field';
/** The pause after the last keystroke before the query is validated (it can ask Elasticsearch for fields). */
const VALIDATION_DELAY_MS = 500;

/**
 * Marks what is wrong with the ES|QL query in `editor`, with the same validation as the YAML
 * editor. It draws nothing itself: it only keeps the markers of the editor's model up to date.
 */
export const EsqlQueryMarkers = ({
  editor,
  text,
}: {
  editor: monaco.editor.IStandaloneCodeEditor;
  text: string;
}) => {
  const { http, application, data, licensing } = useKibana().services;
  const callbacks = useWorkflowEsqlCallbacks({ http, application, data, licensing });

  useEffect(() => {
    const model = editor.getModel();
    if (!model) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const result = await validateEsqlQuery(model.getValue(), callbacks);
      if (stale) return;
      // A query that was not validated has nothing to say: its old markers would be out of date.
      const diagnostics =
        result.kind === 'validated' || result.kind === 'grammar-only' ? result.diagnostics : [];
      monaco.editor.setModelMarkers(
        model,
        MARKER_OWNER,
        esqlDiagnosticsToMarkers(diagnostics, model)
      );
    }, VALIDATION_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [editor, text, callbacks]);

  return null;
};
