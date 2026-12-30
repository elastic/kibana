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
import { workflowIndexName } from '../storage/workflow_storage';
import type { WorkflowsServerPluginStartDeps } from '../types';

export interface FormsUsage extends FormsUsageTaskState {
  form_triggers: number;
  published: number;
}

/**
 * Counts the form triggers and forms in all spaces now. Adds the per-form stats of the last
 * daily `workflows_forms_usage` task run.
 */
export const registerFormsUsageCollector = ({
  usageCollection,
  getStartServices,
}: {
  usageCollection: UsageCollectionSetup;
  getStartServices: StartServicesAccessor<WorkflowsServerPluginStartDeps>;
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
      forms_total: {
        type: 'long',
        _meta: { description: 'Number of workflow forms at the last daily task run' },
      },
      forms_checked: {
        type: 'long',
        _meta: {
          description:
            'Number of workflow forms the last daily task run put in the status counts. Less than forms_total when the run ended early',
        },
      },
      truncated: {
        type: 'boolean',
        _meta: {
          description:
            'True when the last daily task run reached its time budget before it checked every form',
        },
      },
      forms_online: {
        type: 'long',
        _meta: {
          description:
            'Number of published workflow forms that a visitor can open and submit: every status check passes',
        },
      },
      forms_offline: {
        type: 'long',
        _meta: {
          description: 'Number of published workflow forms with one or more offline reasons',
        },
      },
      forms_not_published: {
        type: 'long',
        _meta: {
          description:
            'Number of workflow forms without an access level: never published, or unpublished',
        },
      },
      forms_offline_by_reason: {
        workflows_unavailable: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the license or the offering does not allow workflows. A form with two reasons counts under both',
          },
        },
        forms_disabled: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the forms advanced setting is off. A form with two reasons counts under both',
          },
        },
        encryption_unavailable: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because Kibana has no encryption key. A form with two reasons counts under both',
          },
        },
        form_disabled: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the form switch is off. A form with two reasons counts under both',
          },
        },
        workflow_not_found: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the workflow is deleted or missing. Such a form counts under no reason of the workflow or the form',
          },
        },
        stale_form: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the form belongs to an earlier workflow with the same id. Such a form counts under no reason of the workflow or the form',
          },
        },
        workflow_disabled: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the workflow is disabled. A form with two reasons counts under both',
          },
        },
        workflow_invalid: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the workflow is not valid. A form with two reasons counts under both',
          },
        },
        trigger_missing: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the workflow has no form trigger for the form. A form with two reasons counts under both',
          },
        },
        workflow_private: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the workflow is private. A form with two reasons counts under both',
          },
        },
        no_service_account: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the workflow sets no service account. A form with two reasons counts under both',
          },
        },
        service_accounts_disabled: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because service account bindings are off. A form with two reasons counts under both',
          },
        },
        not_bound: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the workflow is not bound to its service account. A form with two reasons counts under both',
          },
        },
        service_account_missing: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the service account does not exist. A form with two reasons counts under both',
          },
        },
        service_account_disabled: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the service account is disabled. A form with two reasons counts under both',
          },
        },
        service_account_not_assumable: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because Kibana has no credential for the service account. A form with two reasons counts under both',
          },
        },
        unknown: {
          type: 'long',
          _meta: {
            description:
              'Number of published workflow forms that are offline because the status check failed. A form with two reasons counts under both',
          },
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
          string: {
            type: 'long',
            _meta: { description: 'Number of form fields of the JSON Schema type string' },
          },
          number: {
            type: 'long',
            _meta: { description: 'Number of form fields of the JSON Schema type number' },
          },
          integer: {
            type: 'long',
            _meta: { description: 'Number of form fields of the JSON Schema type integer' },
          },
          boolean: {
            type: 'long',
            _meta: { description: 'Number of form fields of the JSON Schema type boolean' },
          },
          array: {
            type: 'long',
            _meta: { description: 'Number of form fields of the JSON Schema type array' },
          },
          object: {
            type: 'long',
            _meta: { description: 'Number of form fields of the JSON Schema type object' },
          },
          other: {
            type: 'long',
            _meta: {
              description: 'Number of form fields without one of the JSON Schema types above',
            },
          },
        },
        by_widget: {
          default: {
            type: 'long',
            _meta: { description: 'Number of form fields without a ui:widget' },
          },
          text: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget text' },
          },
          textarea: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget textarea' },
          },
          email: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget email' },
          },
          uri: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget uri' },
          },
          date: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget date' },
          },
          datetime: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget datetime' },
          },
          time: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget time' },
          },
          updown: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget updown' },
          },
          range: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget range' },
          },
          radio: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget radio' },
          },
          select: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget select' },
          },
          checkbox: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget checkbox' },
          },
          checkboxes: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget checkboxes' },
          },
          toggle: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget toggle' },
          },
          hidden: {
            type: 'long',
            _meta: { description: 'Number of form fields with the ui:widget hidden' },
          },
          other: {
            type: 'long',
            _meta: {
              description:
                'Number of form fields with a ui:widget that is not in the form trigger schema',
            },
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
        published: forms.filter(({ attributes }) => attributes.access != null).length,
      };
    },
  });
  usageCollection.registerCollector(collector);
};
