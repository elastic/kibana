/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { KibanaRequest } from '@kbn/core/server';
import { SECURITY_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import type { MonitorPolicy } from '../../common/runtime_types';
import type { SyntheticsServerSetup } from '../types';
import { DefaultSyntheticsMultiSpaceSettingsRepository } from './synthetics_multi_space_settings_repository';

// The monitor policy lives on the shared `synthetics-settings-multi-space` SO.
// Use a space-aware client with the security extension excluded so monitor writers can read
// the policy during creation without needing saved-object privileges on that type, and so the
// dedicated (already privilege-gated) policy route can share the SO across spaces.
export const buildMultiSpaceSettingsRepository = (
  server: SyntheticsServerSetup,
  request: KibanaRequest
) => {
  const soClient = server.coreStart.savedObjects.getScopedClient(request, {
    excludedExtensions: [SECURITY_EXTENSION_ID],
  });
  return new DefaultSyntheticsMultiSpaceSettingsRepository(soClient);
};

/** The monitor policy that applies to the request's space, and the spaces that share it. */
export const getMonitorPolicy = async (
  server: SyntheticsServerSetup,
  request: KibanaRequest
): Promise<MonitorPolicy> => {
  const settings = await buildMultiSpaceSettingsRepository(server, request).get();
  return {
    allowedMonitorTypes: settings.allowedMonitorTypes ?? [],
    minimumCheckIntervals: settings.minimumCheckIntervals ?? {},
    spaces: settings.spaces,
  };
};

/**
 * The policy wherever it lives, to enforce it on writes. It is read with the internal repository
 * because a user may not see the spaces that share it, and a monitor can be shared into them.
 */
export const getStoredMonitorPolicy = async (
  server: SyntheticsServerSetup
): Promise<MonitorPolicy> => {
  const repository = new DefaultSyntheticsMultiSpaceSettingsRepository(
    server.coreStart.savedObjects.createInternalRepository()
  );
  const settings = await repository.getStored();
  return {
    allowedMonitorTypes: settings?.allowedMonitorTypes ?? [],
    minimumCheckIntervals: settings?.minimumCheckIntervals ?? {},
    spaces: settings?.spaces ?? [],
  };
};

export const hasRestrictions = ({
  allowedMonitorTypes,
  minimumCheckIntervals,
}: MonitorPolicy): boolean =>
  allowedMonitorTypes.length > 0 || Object.values(minimumCheckIntervals).some(Boolean);
