/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import { PORTS } from '../../config/constants';
import type { DevEnvironment } from '../../lib/environment';
import { getPlatformContext } from '../../lib/environment';
import { createPlatformComponents, resolveCollectorImage } from '../../lib/platform';
import { checkKibanaConfig } from '../../lib/status/kibana_config_check';

/**
 * Brings up everything the backend services expect from ECP and a kind cluster lacks.
 * Idempotent: each piece only changes what differs from the desired state.
 */
export const runSetup = async (environment: DevEnvironment): Promise<void> => {
  const { settings, kubectl, log } = environment;

  if (!(await kubectl.isReachable())) {
    throw createFailError(
      `The ${settings.kubeContext} cluster does not answer. Run \`status\` to see what to start.`
    );
  }

  const context = getPlatformContext(environment);
  const image = await resolveCollectorImage(settings);
  log.info(`Project ${context.targetId}, hosted-otel-collector image ${image.tag}`);

  for (const component of createPlatformComponents(context, image)) {
    await log.indent(2, async () => {
      log.info(`${component.name}…`);
      await component.ensure();
    });
  }
  log.success(
    `Local platform is up. Managed OTLP endpoint: http://localhost:${settings.ingestPort}`
  );

  const config = checkKibanaConfig(context);
  if (config.state !== 'ok') {
    log.warning(`Kibana is not configured for this deployment yet:\n${config.fix}`);
  }
  log.debug(`Distributor expected on https://localhost:${PORTS.distributor}`);
};
