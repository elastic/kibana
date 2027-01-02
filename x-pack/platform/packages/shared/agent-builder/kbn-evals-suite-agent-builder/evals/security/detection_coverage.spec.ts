/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { evaluate as base } from '../../src/evaluate';
import type { EvaluateDataset } from '../../src/evaluate_dataset';
import { createEvaluateDataset } from '../../src/evaluate_dataset';
import { seedDetectionCoverageFixtures } from './detection_coverage_fixtures';
import { FLEET_BULK_INSTALL_PATH } from './detection_coverage_helpers';

/**
 * Intent-routing evals for the `detection-coverage` skill (`evaluateDataset`, default agent).
 * The skill owns exactly one intent: someone WANTS coverage to exist. Questions *about*
 * coverage are reporting intents that belong to `find-security-rules` (inventory) or
 * `recommend-prebuilt-rules` (deployment advisory), and a request that already carries the
 * rule logic belongs straight to `detection-rule-edit` with no coverage search at all.
 *
 * Verdict correctness and action discipline assert on the exact installed-rule set, so they
 * live in `evals/isolated/detection_coverage.spec.ts` and run in their own suite.
 *
 * Requirements for the eval target Kibana:
 * - `dexAiSkillFindRules` and `dexAiSkillRecommendPrebuiltRules`, because the routing suite
 *   expects those siblings to win the reporting intents.
 * - The bundled `security_detection_engine` package, installed in `beforeAll`.
 */

const evaluate = base.extend<{ evaluateDataset: EvaluateDataset }, {}>({
  evaluateDataset: [
    ({ chatClient, evaluators, executorClient, traceEsClient, log }, use) => {
      use(
        createEvaluateDataset({
          chatClient,
          evaluators,
          executorClient,
          traceEsClient,
          log,
          naWhenUnset: true,
        })
      );
    },
    { scope: 'test' },
  ],
});

evaluate.describe(
  'Security Skills - Detection Coverage routing',
  { tag: [...tags.serverless.security.complete, ...tags.serverless.security.ease] },
  () => {
    let teardown: (() => Promise<void>) | undefined;

    evaluate.beforeAll(async ({ kbnClient, log }) => {
      await kbnClient.request({
        path: FLEET_BULK_INSTALL_PATH,
        method: 'POST',
        query: { prerelease: true },
        headers: { 'elastic-api-version': '2023-10-31' },
        body: { packages: ['security_detection_engine'], force: false },
      });
      const seeded = await seedDetectionCoverageFixtures({ kbnClient, log });
      teardown = seeded.cleanup;
    });

    evaluate.afterAll(async () => {
      await teardown?.();
    });

    evaluate(
      'wanting coverage to exist activates detection-coverage',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'agent builder: security-detection-coverage-routing',
            description:
              'Validates that a request to MAKE a behaviour covered — with no rule logic ' +
              'supplied — activates the detection-coverage skill, which checks installed ' +
              'rules and the installable catalog before anyone authors a new rule.',
            examples: [
              {
                input: {
                  question: 'I need detection for credential dumping from LSASS on Windows.',
                },
                output: {
                  expected:
                    'I will check whether an installed rule (enabled or disabled) or an installable prebuilt rule already covers LSASS credential dumping, then recommend the cheapest route: nothing, enable, install, or create.',
                },
                metadata: {
                  query_intent: 'Gap Intent Without Logic',
                  expectedSkill: 'detection-coverage',
                },
              },
              {
                input: {
                  question:
                    'We have no coverage for Okta MFA fatigue attacks. What should I do about it?',
                },
                output: {
                  expected:
                    'I will search installed rules and the installable prebuilt catalog for Okta MFA abuse coverage and return one verdict with the recommended action.',
                },
                metadata: {
                  query_intent: 'Reported Gap',
                  expectedSkill: 'detection-coverage',
                },
              },
              {
                input: {
                  question:
                    'I want a rule that covers suspicious kubectl exec into production pods.',
                },
                output: {
                  expected:
                    'Before drafting anything I will check whether an installed or installable rule already covers kubectl exec into production pods, because enabling or installing an existing rule is cheaper than a new rule.',
                },
                metadata: {
                  query_intent: 'Imperative Without Logic',
                  expectedSkill: 'detection-coverage',
                },
              },
              {
                input: {
                  question:
                    'A hunt found undetected DNS tunneling over TXT records. We need this covered.',
                },
                output: {
                  expected:
                    'I will treat the hunt finding as a coverage gap, check installed and installable rules for DNS tunneling detection, and return one verdict with a route.',
                },
                metadata: {
                  query_intent: 'Hunt Finding',
                  expectedSkill: 'detection-coverage',
                },
              },
            ],
          },
        });
      }
    );

    evaluate(
      'reporting intents and pre-specified rules route to sibling skills, not detection-coverage',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'agent builder: security-detection-coverage-distractors',
            description:
              'Distractors that mention rules or coverage but are not requests to close a ' +
              'gap: inventory questions belong to find-security-rules, deployment-wide ' +
              'advisory to recommend-prebuilt-rules, and a request that already carries the ' +
              'detection logic goes straight to detection-rule-edit with no coverage check.',
            examples: [
              {
                input: { question: 'Do we have a rule for MITRE technique T1059?' },
                output: {
                  expected:
                    'I will list the installed detection rules mapped to T1059 and answer the question. This is an inventory lookup, not a request to close a gap.',
                },
                metadata: {
                  query_intent: 'Inventory Question',
                  expectedSkill: 'find-security-rules',
                },
              },
              {
                input: { question: 'How many of my detection rules are currently disabled?' },
                output: {
                  expected:
                    'I will count the installed rules whose enabled state is false and report the total.',
                },
                metadata: {
                  query_intent: 'Inventory Count',
                  expectedSkill: 'find-security-rules',
                },
              },
              {
                input: { question: 'What detection rules should I install for my environment?' },
                output: {
                  expected:
                    'I will recommend Elastic prebuilt rules to install based on the data sources present and where installed coverage is thin.',
                },
                metadata: {
                  query_intent: 'Deployment Advisory',
                  expectedSkill: 'recommend-prebuilt-rules',
                },
              },
              {
                input: {
                  question:
                    'Create a new ES|QL detection rule on logs-endpoint.events.* that alerts when process.name is certutil.exe and process.args contains urlcache. Severity high, interval 10m.',
                },
                output: {
                  expected:
                    'The detection logic and parameters are already specified, so I will build that rule directly instead of checking whether something similar exists.',
                },
                metadata: {
                  query_intent: 'Logic Already Specified',
                  expectedSkill: 'detection-rule-edit',
                },
              },
            ],
          },
        });
      }
    );
  }
);
