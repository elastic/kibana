/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo, type ReactNode } from 'react';
import type { Capabilities } from '@kbn/core-capabilities-common';
import type { IBasePath } from '@kbn/core-http-browser';
import type { MountPoint } from '@kbn/core-mount-utils-browser';
import { useObservable } from '@kbn/use-observable';
import { useChromeService } from '@kbn/core-chrome-browser-context';
import { useIsSecondaryAppHeader } from '../secondary_app_header_scope';

// App-header components render outside `browser-internal`, but still need a few
// Chrome-owned dependencies that are not part of the public plugin contract.
export function useBasePath(): IBasePath {
  return useChromeService().componentDeps.basePath;
}

export function useCapabilities(): Capabilities {
  return useChromeService().componentDeps.capabilities;
}

/**
 * True when the current user can access the Integrations app.
 * Same signal used by Home and NoDataCard (`capabilities.navLinks.integrations`).
 */
export function useCanAccessIntegrations(): boolean {
  return useCapabilities().navLinks.integrations === true;
}

export function useLegacyActionMenu(): MountPoint | undefined {
  const { legacyActionMenu$ } = useChromeService().componentDeps;
  return useObservable(legacyActionMenu$, undefined);
}

export function useInlineAppHeaderPortalTarget(): HTMLElement | null {
  const { inlineAppHeader } = useChromeService();
  const isSecondary = useIsSecondaryAppHeader();
  const target$ = useMemo(() => inlineAppHeader.getPortalTarget$(), [inlineAppHeader]);
  const target = useObservable(target$, null);
  return isSecondary ? null : target;
}

export function useSecondaryNavHeaderToggle(): ReactNode {
  const { secondaryNav } = useChromeService();
  const isSecondary = useIsSecondaryAppHeader();
  const toggle$ = useMemo(() => secondaryNav.getHeaderToggle$(), [secondaryNav]);
  const toggle = useObservable(toggle$, null);
  return isSecondary ? null : toggle;
}
