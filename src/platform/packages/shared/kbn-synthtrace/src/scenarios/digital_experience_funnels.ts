/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Generates EDOT Browser data with known funnel counts, for the tests, the benchmark and the demo of
 * Digital Experience Funnels. Unlike `digital_experience_browser`, nothing is random: the same
 * population is written on every run, so a funnel over it has exact expected counts.
 *
 * The app is `funnel-shop-web`, with two flows (see `helpers/digital_experience_funnels.ts` for the
 * cohorts and `FUNNEL_EXPECTED_COUNTS` for the counts they give):
 * - checkout, 4 steps: the page `/cart`, a click named `checkout` (`#checkout`), the page
 *   `/checkout/payment` and the action `order_placed`. 430 people begin it, 360 click, 250 reach the
 *   payment page and 220 order across their sessions, and 360, 170 and 170 do the same in one session.
 *   A share of the signed-in users (80 of 280) split it over two sessions 30 minutes apart, so a
 *   funnel by user across sessions counts them and a funnel within a session does not
 * - sign-up, 3 steps: the page `/signup`, a click named `create-account` and the action
 *   `account_created`, from 200 anonymous visitors to 120 and 90
 *
 * Signed-in users carry `user.id`, `elastic.user.account` and `elastic.user.attributes.plan` on every
 * record; every visitor carries `elastic.attributes.account` (one of 10), so a funnel can also count
 * by an attribute. Clicks have `browser.user_action.name` and its source.
 *
 * Needs a run of more than two hours, as visits are spread over it and the last one starts two
 * hours before its end. The population is spread over the whole run, whichever worker writes a part
 * of it.
 *
 * Run:
 *   node scripts/synthtrace digital_experience_funnels --from=now-6h --to=now
 */

import type { Scenario } from '../cli/scenario';
import type { OtelDocument } from '../lib/otel/otel_synthtrace_es_client';
import { withClient } from '../lib/utils/with_client';
import { FUNNEL_POPULATION, generateFunnelEvents } from './helpers/digital_experience_funnels';

const scenario: Scenario<OtelDocument> = async ({ logger, from, to, live }) => {
  if (live) {
    throw new Error('digital_experience_funnels writes a fixed population and has no live mode');
  }
  logger.info(
    `Generating ${FUNNEL_POPULATION.sessions} sessions of ${FUNNEL_POPULATION.visitors} visitors with known funnel counts`
  );

  return {
    bootstrap: ({ otelEsClient }) => otelEsClient.installBrowserIndexTemplates(),
    generate: ({ range, clients: { otelEsClient } }) =>
      withClient(otelEsClient, generateFunnelEvents(range, { from, to })),
  };
};

export default scenario;
