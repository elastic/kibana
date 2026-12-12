/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isDeepStrictEqual } from 'util';
import type { ConnectorIngressContext, ConnectorSpec } from '@kbn/connector-specs';
import { parseHandleEventsResult, validateEmittedEvents } from '@kbn/connector-specs';
import type { ConnectorEvents, EventRequest } from '../../emulator/server/event_sender';
import { ingressBodyOf } from '../../emulator/server/event_sender';
import { errorMessage } from '../../emulator/schema/error_message';
import { silentLogger } from '../contract/create_contract_context';
import { createEmulatorFetch } from '../../emulator/fetch/create_emulator_fetch';
import type { EventFixtures } from '../../shared/common/event_fixtures';
import { readEventFixtures, toConnectorEvents } from '../../shared/common/event_fixtures';
import { toResponseFixtures } from '../../shared/common/fixtures';
import { isProtocolSpec } from '../../emulator/fetch/protocol_spec';
import { validateValue } from '../../emulator/schema/schema_violations';
import { sampleSchema } from '../../emulator/engine/sample_schema';
import { webhookBodyOf } from '../../shared/spec/webhooks';
import { normalizeSpecSchema } from '../../emulator/protocols/openapi/normalize_operations';
import type { VendorSpecs } from '../../shared/spec/load_vendor_specs';
import {
  EVENTS,
  hasManifest,
  offlineFetch,
  SILENT_LOG,
} from '../../shared/common/vendor_api_files';
import { loadVendorSpecs } from '../../shared/spec/load_vendor_specs';

// Kibana's ingest route passes the connector the headers it lists, and the query without the token.
const ingressContext = (
  { metadata, events }: ConnectorSpec,
  request: EventRequest
): ConnectorIngressContext => {
  const headers = Object.fromEntries(
    Object.entries(request.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
  );
  const query = Object.fromEntries(
    Object.entries(request.query ?? {}).filter(([name]) => name !== 'token')
  );
  return {
    spaceId: 'default',
    log: silentLogger,
    connectorId: 'emulated-connector',
    connectorTypeId: metadata.id,
    config: {},
    rawBody: ingressBodyOf(request),
    headers: Object.fromEntries((events?.headers ?? []).map((name) => [name, headers[name]])),
    ...(Object.keys(query).length > 0 ? { query } : {}),
  };
};

const handle = async (connector: ConnectorSpec, request: EventRequest) => {
  try {
    const result = await connector.events?.handleEvents(ingressContext(connector, request));
    return parseHandleEventsResult(result);
  } catch (error) {
    return { ok: false as const, message: `handleEvents threw: ${errorMessage(error)}` };
  }
};

/**
 * Runs a connector's `handleEvents` on its event fixtures as Kibana's ingest route would, and
 * returns what is wrong: a result Kibana rejects, emitted events their schemas reject, events
 * other than those the fixture names, a handshake answered wrongly, and event definitions no
 * fixture emits.
 */
export const checkEventFixtures = async (
  connector: ConnectorSpec,
  { handshake, events }: ConnectorEvents
): Promise<string[]> => {
  const definitions = connector.events?.definitions ?? {};
  const problems: string[] = [];
  if (handshake !== undefined) {
    const { expect, ...request } = handshake;
    const result = await handle(connector, request);
    if (!result.ok) {
      problems.push(`handshake: ${result.message}`);
    } else if (
      result.data.type !== 'http' ||
      result.data.httpResponse.status !== expect.status ||
      !isDeepStrictEqual(result.data.httpResponse.body, expect.body)
    ) {
      problems.push(
        `handshake: the connector answers ${JSON.stringify(result.data)}, where the vendor needs ${
          expect.status
        } ${JSON.stringify(expect.body)}`
      );
    }
  }
  const emitted = new Set<string>();
  for (const [key, { emits, ...fixture }] of Object.entries(events)) {
    const unknown = emits.filter((name) => !Object.hasOwn(definitions, name));
    if (unknown.length > 0) {
      problems.push(`${key}: the connector declares no event ${unknown.join(', ')}`);
      continue;
    }
    const result = await handle(connector, fixture);
    if (!result.ok) {
      problems.push(`${key}: ${result.message}`);
      continue;
    }
    const sent = result.data.type === 'emit' ? result.data.events : [];
    const validated = validateEmittedEvents(definitions, sent);
    if (!validated.ok) {
      problems.push(...validated.errors.map((error) => `${key}: ${JSON.stringify(error)}`));
    }
    const expected = emits.map((name) => definitions[name].eventId);
    const actual = sent.map(({ eventId }) => eventId);
    if (!isDeepStrictEqual(actual, expected)) {
      problems.push(
        `${key}: emits ${JSON.stringify(actual)}, where the fixture names ${JSON.stringify(expected)}`
      );
    }
    emits.forEach((name) => emitted.add(name));
  }
  const uncovered = Object.keys(definitions).filter((name) => !emitted.has(name));
  if (uncovered.length > 0) {
    problems.push(`No event fixture emits ${uncovered.join(', ')}`);
  }
  return problems;
};

type EventFixtureEntries = ReadonlyArray<[string, EventFixtures['events'][string]]>;

// The follow-up responses of the event fixtures that have them, checked against the vendor's spec.
const checkFollowUps = (specs: VendorSpecs, entries: EventFixtureEntries): string[] => {
  const emulator = createEmulatorFetch({ specs: specs.specs, pagination: specs.pagination });
  return entries.flatMap(([key, { responses = [] }]) =>
    (emulator.runtimeFixtures.prepare(toResponseFixtures(responses)).rejected ?? []).flatMap(
      ({ operation, violations }) =>
        violations.map(
          ({ message }) => `${key}: the follow-up response of ${operation}: ${message}`
        )
    )
  );
};

// Bodies the vendor may send by the webhook's schema: every field it describes, and only the
// required ones. Fields a handler expects but the vendor doesn't promise fail the second.
const SAMPLED_BODIES = [
  { variant: 'full', requiredOnly: false },
  { variant: 'required-fields-only', requiredOnly: true },
] as const;

// Each fixture's body against the schema of the webhook it names, and the connector's handling
// of bodies sampled from that schema, which must emit what the fixture does.
const checkWebhooks = async (
  connector: ConnectorSpec,
  specs: VendorSpecs,
  entries: EventFixtureEntries
): Promise<string[]> => {
  const definitions = connector.events?.definitions ?? {};
  const problems: string[] = [];
  for (const [key, { webhook, emits, description, responses, ...request }] of entries) {
    if (webhook === undefined) {
      continue;
    }
    const document = specs.specs[webhook.source];
    const body =
      document && !isProtocolSpec(document)
        ? webhookBodyOf(document, webhook.name, request.contentType)
        : undefined;
    if (body === undefined) {
      problems.push(`${key}: ${webhook.source} describes no body of webhook ${webhook.name}`);
      continue;
    }
    // As the emulator does with the schemas of operations, in the document loaded for this check.
    normalizeSpecSchema(body.spec, body.schema.schema);
    const violations = validateValue(body, body.schema, ingressBodyOf(request), {
      path: [],
      subject: `The body of webhook ${webhook.name}`,
      direction: 'request',
    });
    problems.push(...violations.map(({ message }) => `${key}: ${message}`));
    const expected = emits.map((name) => definitions[name]?.eventId);
    for (const { variant, requiredOnly } of SAMPLED_BODIES) {
      const sampled = {
        ...request,
        contentType: 'application/json' as const,
        body: sampleSchema(body.schema.schema, body.spec.document, {
          pointer: body.schema.pointer,
          requiredOnly,
        }),
      };
      const result = await handle(connector, sampled);
      const label = `${key}: on a ${variant} body of webhook ${webhook.name}`;
      if (!result.ok) {
        problems.push(`${label}: ${result.message}`);
        continue;
      }
      const sent = result.data.type === 'emit' ? result.data.events : [];
      const validated = validateEmittedEvents(definitions, sent);
      if (!validated.ok) {
        problems.push(...validated.errors.map((error) => `${label}: ${JSON.stringify(error)}`));
      }
      const actual = sent.map(({ eventId }) => eventId);
      if (!isDeepStrictEqual(actual, expected)) {
        problems.push(
          `${label}: emits ${JSON.stringify(actual)}, where the fixture emits ${JSON.stringify(expected)}`
        );
      }
    }
  }
  return problems;
};

/**
 * Checks the event fixtures in a connector's `vendor_api/events.json`, as `checkEventFixtures`
 * does, that their follow-up responses fit the vendor's spec, and that the bodies of those that
 * name a webhook fit its schema, as bodies sampled from it are handled as theirs are. A connector
 * with events must have the file.
 */
export const checkConnectorEvents = async ({
  connector,
  directory,
}: {
  readonly connector: ConnectorSpec;
  readonly directory: string;
}): Promise<string[]> => {
  const fixtures = await readEventFixtures(directory);
  if (fixtures === undefined) {
    return [
      `No ${EVENTS}: add the events the vendor sends, a fixture for each event the connector declares`,
    ];
  }
  const own = await checkEventFixtures(
    connector,
    toConnectorEvents(connector.metadata.id, fixtures)
  );
  const withResponses = Object.entries(fixtures.events).filter(
    ([, { responses }]) => responses !== undefined && responses.length > 0
  );
  const withWebhooks = Object.entries(fixtures.events).filter(
    ([, { webhook }]) => webhook !== undefined
  );
  if (withResponses.length === 0 && withWebhooks.length === 0) {
    return own;
  }
  if (!hasManifest(directory)) {
    return [
      ...own,
      ...[...withResponses, ...withWebhooks].map(
        ([key]) => `${key}: needs the vendor's spec, but the connector has no recorded vendor API`
      ),
    ];
  }
  const specs = await loadVendorSpecs({
    directory,
    fetchText: offlineFetch('event fixtures are checked against the committed snapshots'),
    log: SILENT_LOG,
  });
  return [
    ...own,
    ...checkFollowUps(specs, withResponses),
    ...(await checkWebhooks(connector, specs, withWebhooks)),
  ];
};

/**
 * What `checkConnectorEvents` finds for a connector with events, each problem prefixed with the
 * file, as recording and drift detection report them; none for a connector without events.
 */
export const eventProblemsOf = async (
  connector: ConnectorSpec,
  directory: string
): Promise<string[]> => {
  if (connector.events === undefined) {
    return [];
  }
  try {
    return (await checkConnectorEvents({ connector, directory })).map(
      (problem) => `${EVENTS}: ${problem}`
    );
  } catch (error) {
    return [`${EVENTS}: the event checks couldn't run: ${errorMessage(error)}`];
  }
};
