/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { evaluate } from './evaluate_setup';

evaluate.describe(
  'Automatic Rule Migration - create skill',
  { tag: [...tags.serverless.security.complete, ...tags.serverless.security.ease] },
  () => {
    evaluate(
      'create intents activate the create skill and show the create-migration card',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'agent builder: automatic-migration-create',
            description: `Validates that requests to migrate or upload rules from another SIEM route to
automatic-migration-rules-create-migration, call show_create_rule_migration_card once,
render the card, and do not ask for files, vendor or name in chat.`,
            examples: [
              {
                input: { question: 'I want to migrate my Splunk detection rules to Elastic.' },
                output: {
                  expected: `Shows the create rule migration card and tells the user to click "Create migration"
to choose their SIEM, upload the rules export and any missing resources, then translate.
Does not ask for a file or a migration name in chat.`,
                },
                metadata: {
                  query_intent: 'Create Rule Migration',
                  expectedSkill: 'automatic-migration-rules-create-migration',
                  expectedOnlyToolId: 'security.siem_migration.show_create_rule_migration_card',
                  shouldNotActivateSkill: 'automatic-migration-rules-start-migration',
                },
              },
              {
                input: { question: 'How do I upload my QRadar rules for translation?' },
                output: {
                  expected: `Shows the create rule migration card and explains the guided setup in the card.
Mentions LaunchPad → Manage Automatic Migrations as the alternative.`,
                },
                metadata: {
                  query_intent: 'Create Rule Migration',
                  expectedSkill: 'automatic-migration-rules-create-migration',
                  expectedOnlyToolId: 'security.siem_migration.show_create_rule_migration_card',
                },
              },
            ],
          },
        });
      }
    );
  }
);
