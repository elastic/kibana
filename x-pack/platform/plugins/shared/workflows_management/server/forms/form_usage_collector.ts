/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StartServicesAccessor } from '@kbn/core/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import { getFormsUsageTaskState, readForms } from './form_usage_task';
import type { FormsUsageTaskState } from './form_usage_task';
import { isFormOnline } from './utils';
import type { WorkflowFormRequestOutcome } from '../api/routes/utils/workflow_audit_logging';
import { workflowIndexName } from '../storage/workflow_storage';
import type { WorkflowsServerPluginStartDeps } from '../types';

export interface FormsUsage extends FormsUsageTaskState {
  form_triggers: number;
  published: number;
  online: number;
}

/** The usage counter type of each submit outcome. Counters hold no URL, secret, IP, or value. */
export const FORM_SUBMISSION_COUNTER_TYPES: Partial<Record<WorkflowFormRequestOutcome, string>> = {
  submitted: 'accepted',
  invalid_input: 'invalid_input',
  not_found: 'not_found',
  rate_limited: 'rate_limited',
  error: 'error',
};

/**
 * Counts the form triggers and forms in all spaces now. Adds the per-form stats of the last
 * daily `workflows_forms_usage` task run.
 */
export const registerFormsUsageCollector = ({
  usageCollection,
  getStartServices,
  canEncrypt,
}: {
  usageCollection: UsageCollectionSetup;
  getStartServices: StartServicesAccessor<WorkflowsServerPluginStartDeps>;
  canEncrypt: boolean;
}): void => {
  const collector = usageCollection.makeUsageCollector<FormsUsage>({
    type: 'workflows_forms',
    isReady: () => true,
    schema: {
      form_triggers: {
        type: 'long',
        _meta: { description: 'Number of workflows with a form trigger, in all spaces' },
      },
      published: {
        type: 'long',
        _meta: { description: 'Number of workflow forms with an access level' },
      },
      online: {
        type: 'long',
        _meta: {
          description:
            'Number of published workflow forms that are enabled, with an encryption key in Kibana',
        },
      },
      submissions_30d: {
        forms_with_any: {
          type: 'long',
          _meta: { description: 'Number of workflows with a form run in the last 30 days' },
        },
        total: {
          type: 'long',
          _meta: { description: 'Number of form runs in the last 30 days' },
        },
        min: {
          type: 'long',
          _meta: {
            description: 'Minimum form runs per workflow with a form run in the last 30 days',
          },
        },
        avg: {
          type: 'float',
          _meta: {
            description: 'Average form runs per workflow with a form run in the last 30 days',
          },
        },
        p50: {
          type: 'long',
          _meta: {
            description: 'Median form runs per workflow with a form run in the last 30 days',
          },
        },
        p90: {
          type: 'long',
          _meta: {
            description:
              '90th percentile of form runs per workflow with a form run in the last 30 days',
          },
        },
        max: {
          type: 'long',
          _meta: {
            description: 'Maximum form runs per workflow with a form run in the last 30 days',
          },
        },
        forms_by_range: {
          '1_10': {
            type: 'long',
            _meta: { description: 'Number of workflows with 1 to 10 form runs in 30 days' },
          },
          '11_100': {
            type: 'long',
            _meta: { description: 'Number of workflows with 11 to 100 form runs in 30 days' },
          },
          '101_1000': {
            type: 'long',
            _meta: { description: 'Number of workflows with 101 to 1000 form runs in 30 days' },
          },
          over_1000: {
            type: 'long',
            _meta: { description: 'Number of workflows with more than 1000 form runs in 30 days' },
          },
        },
      },
      online_without_submissions_30d: {
        type: 'long',
        _meta: { description: 'Number of online forms without a run in the last 30 days' },
      },
      fields: {
        max: {
          type: 'long',
          _meta: { description: 'Maximum number of fields in one form' },
        },
        avg: {
          type: 'float',
          _meta: { description: 'Average number of fields per form' },
        },
        by_type: {
          DYNAMIC_KEY: {
            type: 'long',
            _meta: { description: 'Number of form fields per JSON Schema type, or other' },
          },
        },
        by_widget: {
          DYNAMIC_KEY: {
            type: 'long',
            _meta: { description: 'Number of form fields per ui:widget, or default' },
          },
        },
      },
    },
    fetch: async ({ esClient }) => {
      const [{ savedObjects }, { taskManager }] = await getStartServices();
      const [{ count: formTriggers }, forms, taskState] = await Promise.all([
        // A workflow has at most one form trigger. Its form object can be missing without a key.
        esClient.count({
          index: workflowIndexName,
          ignore_unavailable: true,
          query: {
            bool: {
              filter: [{ term: { triggerTypes: 'form' } }],
              must_not: [{ exists: { field: 'deleted_at' } }],
            },
          },
        }),
        readForms(savedObjects.createInternalRepository([WORKFLOW_FORM_SAVED_OBJECT_TYPE])),
        getFormsUsageTaskState(taskManager),
      ]);
      return {
        ...taskState,
        form_triggers: formTriggers,
        published: forms.filter(({ access }) => access != null).length,
        online: forms.filter((form) => isFormOnline(form, canEncrypt)).length,
      };
    },
  });
  usageCollection.registerCollector(collector);
};
