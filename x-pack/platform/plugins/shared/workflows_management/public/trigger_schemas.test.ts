/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowsExtensionsPublicPluginStart } from '@kbn/workflows-extensions/public';
import { triggerSchemas } from './trigger_schemas';

describe('triggerSchemas.getTriggerSchemaOptions', () => {
  const extensions = {} as WorkflowsExtensionsPublicPluginStart;

  it('includes the form trigger only with workflowsManagement.forms.enabled', () => {
    triggerSchemas.initialize(extensions);
    expect(triggerSchemas.getTriggerSchemaOptions()).toEqual({ includeFormTrigger: false });

    triggerSchemas.initialize(extensions, { formsEnabled: true });
    expect(triggerSchemas.getTriggerSchemaOptions()).toEqual({ includeFormTrigger: true });
  });
});
