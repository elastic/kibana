/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useRef } from 'react';
import { useSelector } from 'react-redux-v7';
import type { monaco } from '@kbn/monaco';
import { createWorkflowContextRegistry } from '../../../../../common/lib/create_workflow_context_registry';
import { useEditorSecrets } from '../../../../entities/secrets';
import type { WorkflowDetailState } from '../../../../entities/workflows/store';
import { selectDetail } from '../../../../entities/workflows/store/workflow_detail/selectors';
import { getCalledWorkflowOutputs } from '../../../../entities/workflows/store/workflow_detail/utils/get_called_workflow_outputs';
import { useGetPropertyHandler } from '../../../../features/validate_workflow_yaml/lib/property_handlers/use_get_property_handler';
import { useKibana } from '../../../../hooks/use_kibana';
import { getCompletionItemProvider } from '../../lib/autocomplete/get_completion_item_provider';
import type { WorkflowEsqlCompletionServices } from '../../lib/autocomplete/suggestions/workflow_esql_completion_services';
import type { WorkflowKqlCompletionServices } from '../../lib/autocomplete/suggestions/workflow_kql_completion_services';
import { useWorkflowEsqlCallbacks } from '../../lib/esql_validation/use_workflow_esql_callbacks';

export const useWorkflowYamlCompletionProvider = (): monaco.languages.CompletionItemProvider => {
  const { services } = useKibana();
  const getPropertyHandler = useGetPropertyHandler();
  const editorState = useSelector(selectDetail);
  const editorStateRef = useRef<WorkflowDetailState>(editorState);
  editorStateRef.current = editorState;

  // Independent from the validator's instance — completion and validation
  // each subscribe to the licensing/sources callbacks separately. Kept in a
  // ref so the memoized completion provider doesn't need to rebuild every
  // time the upstream services memo recomputes.
  const esqlCallbacks = useWorkflowEsqlCallbacks({
    http: services.http,
    application: services.application,
    data: services.data,
    licensing: services.licensing,
  });
  const esqlCallbacksRef = useRef(esqlCallbacks);
  esqlCallbacksRef.current = esqlCallbacks;

  // Read when completion runs, so that the provider is not built again when the secrets load.
  const secrets = useEditorSecrets();
  const secretsRef = useRef(secrets);
  secretsRef.current = secrets;

  const registry = useMemo(
    () =>
      createWorkflowContextRegistry(services.workflowsExtensions, (workflowId) =>
        getCalledWorkflowOutputs(editorStateRef.current.workflows, workflowId)
      ),
    [services.workflowsExtensions]
  );

  const completionProvider = useMemo(() => {
    const getKqlServices = (): WorkflowKqlCompletionServices => ({
      kql: services.kql,
      fieldFormats: services.fieldFormats,
    });
    const getEsqlServices = (): WorkflowEsqlCompletionServices => ({
      callbacks: esqlCallbacksRef.current,
    });
    return getCompletionItemProvider(
      registry,
      () => editorStateRef.current,
      getKqlServices,
      getPropertyHandler,
      getEsqlServices,
      () => secretsRef.current?.list
    );
  }, [getPropertyHandler, registry, services.fieldFormats, services.kql]);

  return completionProvider;
};
