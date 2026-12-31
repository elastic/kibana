/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pick } from 'lodash';
import { stringify } from 'yaml';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { errorMessage } from '../emulator/schema/error_message';
import { checkDeclarativeSpec } from './check_declarative_spec';
import type { PortConfig } from './connector_config';
import type { DeclarativeTest } from './drop_refused';
import { dropRefused, fallbackTest } from './drop_refused';
import { fail } from './not_portable';
import type { PortedAction } from './port_action';
import { Placeholders } from './placeholders';
import type { RecordedActions, Skipped } from './port_actions';
import { portActions } from './port_actions';
import { runHandler } from './run_handler';
import type { DeclarativeSchema } from './schema_to_declarative';
import type { AuthRewrite } from './secret_auth';
import { withoutSecretAuth } from './secret_auth';
import { withStaticHeaders } from './static_headers';
import type { AuthEntry } from './usable_auth';
import { usableAuth } from './usable_auth';
import { authTypeIdOf } from '../shared/common/auth_type_specs';
import { toRequest } from './to_request';

export interface BuiltSpec {
  readonly yaml: string;
  /** The actions it declares. */
  readonly actions: readonly string[];
}

/** What the port found out about one connector. */
export interface ConnectorPort {
  /** The actions the declarative format can express. */
  readonly actions: Record<string, PortedAction>;
  /** The actions it can't, with the reason. */
  readonly skippedActions: Record<string, Skipped>;
  /** Set when the connector as a whole is left out, which counts against each action not listed above. */
  readonly skipped?: Skipped;
  /**
   * The connector's declarative spec with only the named actions, or `undefined` when no test
   * request goes with them. An action whose request wasn't recorded is not in it. Missing when the
   * connector as a whole is left out before its spec is built.
   */
  readonly specFor?: (names: readonly string[]) => BuiltSpec | undefined;
}

type Config = Record<string, DeclarativeSchema | Record<string, unknown>>;

const connectorUrlOf = (
  config: PortConfig,
  baseUrlField: string | undefined,
  used: string
): Config => {
  const properties: Config = {};
  const configMeta = { validate: { allowedHosts: true } };
  const sourceProperties = config.schema.properties;
  if (used.includes('config.baseUrl')) {
    if (baseUrlField) {
      properties.baseUrl = {
        ...sourceProperties[baseUrlField],
        format: 'uri',
        meta: { ...configMeta },
      };
    } else if (config.originTemplate) {
      const shape = config.originTemplate.replace(/\{\{ config\.([A-Za-z0-9_]+) \}\}/g, '<$1>');
      properties.baseUrl = {
        type: 'string',
        format: 'uri',
        description: `API URL, ${shape}`,
        meta: configMeta,
      };
    } else if (config.derivedOrigin) {
      properties.baseUrl = {
        type: 'string',
        format: 'uri',
        default: config.derivedOrigin,
        description: `API URL for your ${(config.derivedFields ?? []).join(' and ')}`,
        meta: configMeta,
      };
    }
  }
  return properties;
};

/** The spec's config: the base URL, and the fields the requests use. */
const buildConfig = (
  config: PortConfig,
  baseUrlField: string | undefined,
  test: DeclarativeTest | undefined,
  actions: Record<string, PortedAction>
): Record<string, unknown> => {
  const used = JSON.stringify([
    test,
    ...Object.values(actions).map(({ declarative }) => declarative.request),
  ]);
  const properties = connectorUrlOf(config, baseUrlField, used);
  for (const [name, property] of Object.entries(config.schema.properties)) {
    if (
      name !== baseUrlField &&
      name !== 'baseUrl' &&
      (used.includes(`config.${name} `) || used.includes(`config.${name}?`))
    ) {
      properties[name] = property;
    }
  }
  const baseUrl = properties.baseUrl as { default?: unknown } | undefined;
  const required = (config.schema.required ?? [])
    .map((name) => (name === baseUrlField ? 'baseUrl' : name))
    .concat(baseUrl && baseUrl.default === undefined ? ['baseUrl'] : [])
    .filter((name, index, all) => name in properties && all.indexOf(name) === index);
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    ...(required.length > 0 && { required }),
  };
};

/** The connector's own test handler as a request, when it has one the format can express. */
const buildOwnTest = async (
  spec: ConnectorSpec,
  config: PortConfig,
  authType: string,
  rewrite: AuthRewrite | undefined,
  baseUrlField: string | undefined,
  staticHeaders: Record<string, string>
): Promise<DeclarativeTest | undefined> => {
  if (!spec.test?.enabled || !spec.test.handler) {
    return undefined;
  }
  try {
    const recorded = await runHandler(spec.test.handler as never, {
      input: undefined,
      config: structuredClone(config.values),
      authType,
    });
    let { call } = recorded;
    if (recorded.ownAuth) {
      const rewritten = withoutSecretAuth(call);
      if (!rewritten || JSON.stringify(rewritten.auth) !== JSON.stringify(rewrite)) {
        return fail('it applies auth itself', 'custom_auth');
      }
      call = rewritten.call;
    }
    const context = { placeholders: new Placeholders(), objects: [] };
    for (const [token, templatePath] of config.tokens) {
      context.placeholders.byToken.set(token, templatePath);
    }
    config.currentBaseField = undefined;
    const run = { ...recorded, call };
    const { request } = toRequest(
      { full: run, minimal: run, minimalInput: undefined, flipped: [], enums: [] },
      context,
      config
    );
    if (config.currentBaseField && baseUrlField && config.currentBaseField !== baseUrlField) {
      fail('it starts from another config URL', 'multiple_urls');
    }
    return {
      ...(spec.test.description && { description: spec.test.description }),
      request: withStaticHeaders(request, staticHeaders),
    };
  } catch {
    return undefined;
  }
};

interface SpecDocument {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly version: string;
  readonly metadata: Record<string, unknown>;
  readonly config: Record<string, unknown>;
  readonly auth: { readonly types: AuthEntry[] };
  readonly actions: Record<string, unknown>;
  readonly test: DeclarativeTest | undefined;
}

const documentOf = (
  spec: ConnectorSpec,
  config: PortConfig,
  baseUrlField: string | undefined,
  auth: AuthEntry[],
  test: DeclarativeTest | undefined,
  actions: Record<string, PortedAction>
): SpecDocument => {
  const { metadata } = spec;
  const features = (metadata.supportedFeatureIds ?? []).filter((feature) =>
    ['workflows', 'agentBuilder'].includes(feature)
  );
  return {
    schemaVersion: 1,
    id: metadata.id,
    version: '1.0',
    metadata: {
      displayName: metadata.displayName,
      description: metadata.description,
      ...(metadata.docsUrl && { docsUrl: metadata.docsUrl }),
      minimumLicense: metadata.minimumLicense ?? 'enterprise',
      ...(metadata.isTechnicalPreview !== undefined && {
        isTechnicalPreview: metadata.isTechnicalPreview,
      }),
      supportedFeatureIds: features.length === 0 ? ['workflows'] : features,
    },
    config: buildConfig(config, baseUrlField, test, actions),
    auth: { types: auth },
    actions: Object.fromEntries(
      Object.entries(actions).map(([name, { declarative }]) => [name, declarative])
    ),
    test,
  };
};

/** The YAML of a declarative spec, which Kibana's own parser reads. */
export const specYaml = (document: object): string =>
  stringify(document, { lineWidth: 0 }).replace(/^version: "1.0"$/m, 'version: 1.0');

/**
 * The actions that decide what a connector's actions share: those that are portable as they are. The
 * ones with a handler's own fallback only decide when there are no others.
 */
const decidingActions = <T extends Pick<PortedAction, 'handlerDefaults'>>(
  actions: readonly T[]
): readonly T[] => {
  const portable = actions.filter(({ handlerDefaults }) => handlerDefaults.length === 0);
  return portable.length > 0 ? portable : actions;
};

const authKeyOf = ({ authRewrite }: Pick<PortedAction, 'authRewrite'>): string =>
  authRewrite ? JSON.stringify(authRewrite) : '';

/**
 * The auth most actions use: a rewrite, or none when they leave auth to the auth type, which also
 * wins a tie as it keeps the connector's own auth types. `otherAuth` names the other actions.
 */
export const pickAuth = (
  actions: Readonly<Record<string, Pick<PortedAction, 'authRewrite' | 'handlerDefaults'>>>
): { rewrite: AuthRewrite | undefined; otherAuth: string[] } => {
  const byAuth = new Map<string, { rewrite: AuthRewrite | undefined; count: number }>([
    ['', { rewrite: undefined, count: 0 }],
  ]);
  for (const action of decidingActions(Object.values(actions))) {
    const key = authKeyOf(action);
    const { count } = byAuth.get(key) ?? { count: 0 };
    byAuth.set(key, { rewrite: action.authRewrite, count: count + 1 });
  }
  // The sort is stable, so the first of equally common ones wins.
  const [[kept, { rewrite }]] = [...byAuth].sort(([, a], [, b]) => b.count - a.count);
  return {
    rewrite,
    otherAuth: Object.keys(actions).filter((name) => authKeyOf(actions[name]) !== kept),
  };
};

/**
 * Leaves out the actions whose handler has its own fallback for an input. This comes after every
 * other check, so the code means that nothing else keeps the action from being portable.
 */
export const leaveOutHandlerDefaults = (port: ConnectorPort): ConnectorPort => {
  const actions = { ...port.actions };
  const skippedActions = { ...port.skippedActions };
  for (const [name, { handlerDefaults }] of Object.entries(actions)) {
    if (handlerDefaults.length > 0) {
      // A fallback made from config or another input can't be a schema's default, which is fixed.
      const isFixed = !handlerDefaults.some((found) =>
        / falls back to (?:(?:config|input)\.|.*\{\{ (?:config|input)\.)/.test(found)
      );
      const from = isFixed ? '' : ', from config or another input';
      skippedActions[name] = {
        reason: `it has its own fallback for an input${from}: ${handlerDefaults.join(', ')}`,
        code: isFixed ? 'handler_default' : 'config_default',
      };
      delete actions[name];
    }
  }
  return { ...port, actions, skippedActions };
};

const authTypesOf = (spec: ConnectorSpec): string =>
  (spec.auth?.types ?? []).map(authTypeIdOf).join(', ') || 'none';

/**
 * Records every action of a connector and builds its declarative spec, leaving out the actions the
 * format can't express, or Kibana's parser refuses, with the reason.
 */
export const portConnector = async (spec: ConnectorSpec): Promise<ConnectorPort> => {
  const auth = usableAuth(spec);
  if (auth.length === 0) {
    return {
      actions: {},
      skippedActions: {},
      skipped: { reason: `no auth type a declarative spec can use (${authTypesOf(spec)})` },
    };
  }
  const authIds = auth.map(authTypeIdOf);
  const staticHeaders = Object.fromEntries(
    Object.entries(spec.auth?.headers ?? {}).map(([key, value]) => [key, String(value)])
  );

  // Handlers that check their inputs' or config's shape may refuse the placeholders; those actions
  // are recorded again with digit strings.
  let recorded: RecordedActions = await portActions(spec, authIds, staticHeaders, false);
  const refusedNames = Object.keys(recorded.skippedActions).filter((name) =>
    /throws with these inputs|recording failed/.test(recorded.skippedActions[name].reason)
  );
  if (refusedNames.length > 0) {
    const again = await portActions(spec, authIds, staticHeaders, true);
    if (Object.keys(recorded.actions).length === 0 && Object.keys(again.actions).length > 0) {
      recorded = again;
    } else {
      const actions = { ...recorded.actions };
      const skippedActions = { ...recorded.skippedActions };
      for (const name of refusedNames.filter((candidate) => again.actions[candidate])) {
        actions[name] = again.actions[name];
        delete skippedActions[name];
      }
      recorded = { config: recorded.config, actions, skippedActions };
    }
  }
  const { config } = recorded;
  const actions = { ...recorded.actions };
  const skippedActions = { ...recorded.skippedActions };

  // Handlers that send a key as is: their auth becomes api_key_query or api_key_header. A spec has
  // one or the other, so the auth most actions use is kept, and the others' actions are left out.
  const { rewrite, otherAuth } = pickAuth(actions);
  for (const name of otherAuth) {
    skippedActions[name] = {
      reason: rewrite
        ? `it needs other auth than the actions that send the key as ${rewrite.type} (${JSON.stringify(rewrite.defaults)})`
        : "it sends the key itself, and most actions leave auth to the connector's auth type",
      code: 'custom_auth',
    };
    delete actions[name];
  }
  const ownAuthTypes = new Set(Object.values(actions).flatMap(({ ownAuth }) => ownAuth));
  const keptAuth: AuthEntry[] = rewrite
    ? [{ ...rewrite, defaults: { ...rewrite.defaults } }]
    : auth.filter((entry) => !ownAuthTypes.has(authTypeIdOf(entry)));
  if (keptAuth.length === 0 && Object.keys(actions).length > 0) {
    return {
      actions,
      skippedActions,
      skipped: {
        reason: 'every auth type is one its handlers apply themselves',
        code: 'custom_auth',
      },
    };
  }
  // One base URL: the config URL most actions start from; the others' actions are left out. Actions
  // with a literal URL have no say in it.
  const byField = new Map<string, number>();
  const fromConfig = Object.values(actions).filter(({ baseUrlField: field }) => field);
  for (const { baseUrlField: field } of decidingActions(fromConfig)) {
    if (field) {
      byField.set(field, (byField.get(field) ?? 0) + 1);
    }
  }
  const [baseUrlField] = [...byField.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  for (const [name, { baseUrlField: field }] of Object.entries(actions)) {
    if (field && field !== baseUrlField) {
      skippedActions[name] = {
        reason: `it starts from config.${field}, and a declarative spec has one base URL (config.${baseUrlField})`,
        code: 'multiple_urls',
      };
      delete actions[name];
    }
  }

  const ownTest = await buildOwnTest(
    spec,
    config,
    authIds[0],
    rewrite,
    baseUrlField,
    staticHeaders
  );
  const yamlOf = (test: DeclarativeTest, usedActions: Record<string, PortedAction>) =>
    specYaml(documentOf(spec, config, baseUrlField, keptAuth, test, usedActions));

  const port = dropRefused({
    actions,
    skippedActions,
    test: ownTest ?? fallbackTest(actions),
    check: (usedTest, usedActions) => checkDeclarativeSpec(yamlOf(usedTest, usedActions)),
  });
  return {
    ...leaveOutHandlerDefaults(port),
    // Built again from the actions left: a test copied from another action, or config only another
    // action reads, has no place in it.
    specFor: (names) => {
      const usedActions = pick(port.actions, names);
      for (const test of [ownTest, fallbackTest(usedActions)]) {
        const yaml = test && yamlOf(test, usedActions);
        const checked = yaml && checkDeclarativeSpec(yaml);
        if (checked && checked.valid) {
          return { yaml, actions: checked.actions };
        }
      }
      return undefined;
    },
  };
};

/** Throws away what a failed port left, as a connector that couldn't be ported at all. */
export const failedPort = (error: unknown): ConnectorPort => ({
  actions: {},
  skippedActions: {},
  skipped: { reason: `the port failed: ${errorMessage(error).split('\n')[0]}` },
});
