/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DevEnvironment } from '../environment';
import { getPlatformContext } from '../environment';
import type { CheckResult, PlatformContext } from '../platform';
import {
  checkUnitDeployment,
  checkUnitTopics,
  createPlatformComponents,
  resolveCollectorImage,
} from '../platform';
import { checkBackendServices } from './backend_checks';
import { checkData } from './data_checks';
import { checkKibanaConfig } from './kibana_config_check';
import { checkPrerequisites } from './prerequisite_checks';
import type { StatusSection } from './report';

export { hasMissing, printStatusReport } from './report';
export type { StatusSection } from './report';

const checkPlatform = async (context: PlatformContext): Promise<CheckResult[]> => {
  const image = await resolveCollectorImage(context.settings);
  const components = createPlatformComponents(context, image);
  return Promise.all(components.map((component) => component.check()));
};

/** A failed check is itself a finding, not a reason to lose the rest of the report. */
const settle = async (label: string, run: () => Promise<CheckResult[]>): Promise<CheckResult[]> => {
  try {
    return await run();
  } catch (error) {
    return [{ state: 'missing', label, detail: (error as Error).message }];
  }
};

/**
 * Inspects the whole local deployment, outside in: the machine, the services the developer
 * starts, the pieces `setup` adds, Kibana's configuration, and finally the data.
 */
export const collectStatus = async (environment: DevEnvironment): Promise<StatusSection[]> => {
  const sections: StatusSection[] = [
    { title: 'Prerequisites', checks: await checkPrerequisites(environment) },
    { title: 'Services you start', checks: await checkBackendServices(environment) },
  ];

  let context: PlatformContext;
  try {
    context = getPlatformContext(environment);
  } catch {
    // Without a project id nothing below can be located; the section above says why.
    return sections;
  }

  sections.push(
    {
      title: 'Local platform (`setup`)',
      checks: await settle('Local platform', () => checkPlatform(context)),
    },
    { title: 'Kibana configuration', checks: [checkKibanaConfig(context)] },
    {
      title: 'Unit and data',
      checks: await settle('Unit and data', async () => {
        const unitTopics = await checkUnitTopics(context);
        return [
          await checkUnitDeployment(context),
          ...(unitTopics ? [unitTopics] : []),
          ...(await checkData(environment)),
        ];
      }),
    }
  );
  return sections;
};
