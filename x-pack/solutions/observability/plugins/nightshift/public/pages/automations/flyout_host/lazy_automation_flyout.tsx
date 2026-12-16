/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { CoreStart } from '@kbn/core/public';
import type {
  AgenticInvestigationsPublicPluginSetup,
  ViaFlyoutProps,
  ViaFlyoutRegistration,
} from '@kbn/agentic-investigations-plugin/public';
import { NIGHTSHIFT_AUTOMATION_LOCATOR_ID } from '@kbn/deeplinks-observability';
import type { NightshiftStartDependencies } from '../../../types';

// The plugin entry loads on every page, so it imports this file with `import()` rather than
// statically, and the flyout itself loads through `React.lazy` only when one opens.
const LazyAutomationFlyoutHost = React.lazy(async () => {
  const { AutomationFlyoutHost } = await import('./automation_flyout_host');
  return { default: AutomationFlyoutHost };
});

export const getAutomationId = ({ automationId }: ViaFlyoutProps['params']): string | undefined =>
  typeof automationId === 'string' && automationId.length > 0 ? automationId : undefined;

/** The flyout Nightshift registers for the automation locator. */
export const createLazyAutomationFlyout = ({
  coreStart,
  pluginsStart,
  ensureEbtEvents,
  canOpen,
}: {
  coreStart: CoreStart;
  pluginsStart: NightshiftStartDependencies;
  /** Registers Nightshift's analytics event types; the app does it on mount, this host may not. */
  ensureEbtEvents: () => Promise<void>;
  canOpen: () => boolean;
}): ViaFlyoutRegistration => {
  const AutomationFlyoutForLocator = ({ params, onClose }: ViaFlyoutProps) => (
    <React.Suspense fallback={null}>
      <LazyAutomationFlyoutHost
        automationId={getAutomationId(params)}
        onClose={onClose}
        coreStart={coreStart}
        pluginsStart={pluginsStart}
        ensureEbtEvents={ensureEbtEvents}
      />
    </React.Suspense>
  );
  return { Component: AutomationFlyoutForLocator, canOpen };
};

/** Registers the automation flyout with agentic investigations. */
export const registerAutomationFlyout = ({
  agenticInvestigations,
  ...flyoutDeps
}: Parameters<typeof createLazyAutomationFlyout>[0] & {
  agenticInvestigations: AgenticInvestigationsPublicPluginSetup;
}): void => {
  agenticInvestigations.registerViaFlyout(
    NIGHTSHIFT_AUTOMATION_LOCATOR_ID,
    createLazyAutomationFlyout(flyoutDeps)
  );
};
