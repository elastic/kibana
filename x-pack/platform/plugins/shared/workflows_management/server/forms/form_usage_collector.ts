/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StartServicesAccessor } from '@kbn/core/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import type { WorkflowFormAttributes } from './form_saved_object';
import type { FormResult } from './form_submission';
import { isFormOnline } from './utils';
import { workflowIndexName } from '../storage/workflow_storage';

export interface FormsUsage {
  form_triggers: number;
  published: number;
  online: number;
}

/** The usage counter of each submit result. Counters hold no URL, secret, IP, or submitted value. */
export const FORM_SUBMISSION_COUNTERS: Partial<Record<FormResult['status'], string>> = {
  submitted: 'form_submission_accepted',
  invalid: 'form_submission_invalid_input',
  not_found: 'form_submission_not_found',
  rate_limited: 'form_submission_rate_limited',
};

const PER_PAGE = 1000;

/** Counts the form triggers and forms in all spaces. Reads only the `access` and `enabled` form attributes. */
export const registerFormsUsageCollector = ({
  usageCollection,
  getStartServices,
  canEncrypt,
}: {
  usageCollection: UsageCollectionSetup;
  getStartServices: StartServicesAccessor;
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
    },
    fetch: async ({ esClient }) => {
      const [{ savedObjects }] = await getStartServices();
      // A workflow has at most one form trigger. Its form object can be missing without a key.
      const { count: formTriggers } = await esClient.count({
        index: workflowIndexName,
        ignore_unavailable: true,
        query: {
          bool: {
            filter: [{ term: { triggerTypes: 'form' } }],
            must_not: [{ exists: { field: 'deleted_at' } }],
          },
        },
      });
      const finder = savedObjects
        .createInternalRepository([WORKFLOW_FORM_SAVED_OBJECT_TYPE])
        .createPointInTimeFinder<Pick<WorkflowFormAttributes, 'access' | 'enabled'>>({
          type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
          namespaces: ['*'],
          fields: ['access', 'enabled'],
          perPage: PER_PAGE,
        });
      const usage: FormsUsage = { form_triggers: formTriggers, published: 0, online: 0 };
      try {
        for await (const { saved_objects: forms } of finder.find()) {
          for (const { attributes } of forms) {
            if (attributes.access != null) usage.published++;
            if (isFormOnline(attributes, canEncrypt)) usage.online++;
          }
        }
      } finally {
        await finder.close();
      }
      return usage;
    },
  });
  usageCollection.registerCollector(collector);
};
