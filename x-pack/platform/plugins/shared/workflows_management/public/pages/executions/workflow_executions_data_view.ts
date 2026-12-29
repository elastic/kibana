/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataViewSpec, FieldSpec } from '@kbn/data-views-plugin/common';
import { DataView } from '@kbn/data-views-plugin/common';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import {
  EXECUTOR_FILTER_FIELDS,
  RAN_AS_PROFILE_FIELD,
  RUN_AS_MODE_FIELD,
} from './workflow_executions_page_constants';
import { WORKFLOWS_EXECUTIONS_DATA_VIEW_TITLE } from '../../../common';

export const WORKFLOW_EXECUTIONS_DATA_VIEW_ID = 'workflows-executions-adhoc';

const keywordField = (name: string): FieldSpec => ({
  name,
  type: 'string',
  esTypes: ['keyword'],
  searchable: true,
  aggregatable: true,
  readFromDocValues: true,
  scripted: false,
});

const dateField = (name: string): FieldSpec => ({
  name,
  type: 'date',
  esTypes: ['date'],
  searchable: true,
  aggregatable: true,
  readFromDocValues: true,
  scripted: false,
});

const booleanField = (name: string): FieldSpec => ({
  name,
  type: 'boolean',
  esTypes: ['boolean'],
  searchable: true,
  aggregatable: true,
  readFromDocValues: true,
  scripted: false,
});

const WORKFLOW_EXECUTIONS_FIELD_SPECS: Record<string, FieldSpec> = {
  startedAt: dateField('startedAt'),
  createdAt: dateField('createdAt'),
  finishedAt: dateField('finishedAt'),
  id: keywordField('id'),
  runName: keywordField('runName'),
  workflowId: keywordField('workflowId'),
  status: keywordField('status'),
  triggeredBy: keywordField('triggeredBy'),
  executedBy: keywordField('executedBy'),
  'executedByUser.name': keywordField('executedByUser.name'),
  [RAN_AS_PROFILE_FIELD]: keywordField(RAN_AS_PROFILE_FIELD),
  [RUN_AS_MODE_FIELD]: keywordField(RUN_AS_MODE_FIELD),
  'effectiveIdentity.id': keywordField('effectiveIdentity.id'),
  'effectiveIdentity.type': keywordField('effectiveIdentity.type'),
  createdBy: keywordField('createdBy'),
  isTestRun: booleanField('isTestRun'),
  spaceId: keywordField('spaceId'),
};

export const WORKFLOW_EXECUTIONS_DATA_VIEW_SPEC: DataViewSpec = {
  id: WORKFLOW_EXECUTIONS_DATA_VIEW_ID,
  title: WORKFLOWS_EXECUTIONS_DATA_VIEW_TITLE,
  timeFieldName: 'startedAt',
  allowHidden: true,
  fields: WORKFLOW_EXECUTIONS_FIELD_SPECS,
};

/** Data view for the executions filters. Executor fields are omitted when identities are hidden. */
export function getWorkflowExecutionsFilterDataViewSpec(showExecutor: boolean): DataViewSpec {
  if (showExecutor) {
    return WORKFLOW_EXECUTIONS_DATA_VIEW_SPEC;
  }

  const fields = { ...WORKFLOW_EXECUTIONS_FIELD_SPECS };
  for (const fieldName of EXECUTOR_FILTER_FIELDS) {
    delete fields[fieldName];
  }

  return {
    ...WORKFLOW_EXECUTIONS_DATA_VIEW_SPEC,
    fields,
  };
}

export function createWorkflowExecutionsDataView(
  fieldFormats: FieldFormatsStart,
  showExecutor = true
): DataView {
  return new DataView({
    spec: {
      ...getWorkflowExecutionsFilterDataViewSpec(showExecutor),
      allowNoIndex: true,
    },
    fieldFormats,
    metaFields: ['_id', '_type', '_source'],
  });
}
