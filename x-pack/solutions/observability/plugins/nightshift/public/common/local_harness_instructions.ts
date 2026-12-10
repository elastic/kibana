/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export type LocalHarnessTask = 'owners' | 'wiki' | 'automations' | 'detections' | 'general';

// PLACEHOLDER: the Elastic CLI and these commands are illustrative until the real CLI ships.
const COMMANDS: Record<LocalHarnessTask, string[]> = {
  owners: [
    'elastic nightshift teams list',
    'elastic nightshift services get <service>',
    'elastic nightshift owners report --service <service> --team <team> --url <page-you-read>',
  ],
  wiki: [
    'elastic nightshift wiki search "<topic>"',
    'elastic nightshift wiki get <page-id>',
    'elastic nightshift wiki write <page-id> --file page.md',
  ],
  automations: [
    'elastic nightshift automations list',
    'elastic nightshift automations create --file automation.yaml',
  ],
  detections: [
    'elastic nightshift detections list --team <team>',
    'elastic nightshift detections enable <detection-id>',
  ],
  general: [
    'elastic nightshift --help',
    'elastic nightshift teams list',
    'elastic nightshift wiki search "<topic>"',
  ],
};

export interface LocalHarnessInstructionsInput {
  /** The message the button drafts for the Nightshift agent. */
  task: string;
  /** Origin plus base path of this Kibana. */
  kibanaUrl: string;
  /** The kind of task, to pick the example commands. */
  topic?: LocalHarnessTask;
}

/**
 * Placeholder text to paste into a local coding agent: install the Elastic CLI, what to ask the
 * agent, and how to do it with the CLI. It holds no key; the person signs in themselves.
 */
export const buildLocalHarnessInstructions = ({
  task,
  kibanaUrl,
  topic = 'general',
}: LocalHarnessInstructionsInput): string =>
  [
    i18n.translate('xpack.nightshift.localHarness.placeholder', {
      defaultMessage: '(Placeholder instructions: the Elastic CLI is not released yet.)',
    }),
    '',
    i18n.translate('xpack.nightshift.localHarness.installHeading', {
      defaultMessage: '1. Install the Elastic CLI and point it at this Kibana',
    }),
    'npm install -g @elastic/cli',
    `elastic login --url ${kibanaUrl}`,
    '',
    i18n.translate('xpack.nightshift.localHarness.askHeading', {
      defaultMessage: '2. Tell your coding agent',
    }),
    task.trim(),
    '',
    i18n.translate('xpack.nightshift.localHarness.howHeading', {
      defaultMessage: '3. How it does this with the Elastic CLI',
    }),
    ...COMMANDS[topic].map((command) => `  ${command}`),
  ].join('\n');
