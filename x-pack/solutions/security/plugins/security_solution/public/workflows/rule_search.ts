/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type {
  PublicTriggerDefinition,
  WorkflowsExtensionsPublicPluginSetup,
} from '@kbn/workflows-extensions/public';
import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';

const securityWorkflowIcon: React.ComponentType = React.lazy(() =>
  import('@elastic/eui/es/components/icon/assets/app_security').then(({ icon }) => ({
    default: icon,
  }))
);

const sparklesIcon: React.ComponentType = React.lazy(() =>
  import('@elastic/eui/es/components/icon/assets/sparkles').then(({ icon }) => ({
    default: icon,
  }))
);

/**
 * Registers the rules changed trigger and the sync step of AI search for installed rules, with
 * the same condition as on the server: the feature flag.
 */
export const registerRuleSearchWorkflowExtensions = (
  workflowsExtensions: WorkflowsExtensionsPublicPluginSetup
): void => {
  workflowsExtensions.registerTriggerDefinition(() =>
    import('../../common/workflows/triggers/rules/rules_changed').then(
      ({ rulesChangedTriggerDef }): PublicTriggerDefinition => ({
        ...rulesChangedTriggerDef,
        icon: securityWorkflowIcon,
      })
    )
  );
  workflowsExtensions.registerStepDefinition(() =>
    import('../../common/workflows/step_types/rule_search').then(
      ({ syncRuleSearchIndexStepDefinition }) =>
        createPublicStepDefinition({ ...syncRuleSearchIndexStepDefinition, icon: sparklesIcon })
    )
  );
};
