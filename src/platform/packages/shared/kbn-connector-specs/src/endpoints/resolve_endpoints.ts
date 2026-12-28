/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSandbox } from '../connector_spec';
import { endpointsFileSchema, type EndpointsFile } from './endpoints_file';
import { parseUrlTemplate } from './url_template';

type Server = EndpointsFile['servers'][number];
type Values = Readonly<Record<string, string>>;

const SANDBOX_PURPOSES: ReadonlySet<string> = new Set(['api', 'mcp', 'git']);

/** Validates the content of a connector's `endpoints.json`; throws when it breaks a rule. */
export const defineEndpoints = (json: unknown): EndpointsFile => endpointsFileSchema.parse(json);

const fill = (template: string, values: Values): string =>
  template.replace(/\{([a-z][a-zA-Z0-9]*)\}/g, (_, name: string) => values[name] ?? `{${name}}`);

const hostOf = (url: string): string => new URL(url).hostname;

const usedVariables = (server: Server): string[] => {
  const parsed = parseUrlTemplate(server.url);
  return 'parts' in parsed ? [...new Set(parsed.parts.map(({ variable }) => variable))] : [];
};

const globToRegExp = (glob: string): string =>
  `([a-z0-9-]+\\.)+${glob.slice(2).replace(/[.]/g, '\\.')}`;

/** A regular expression source for a host that matches any of the globs (`*.vendor.com`). */
export const hostPatternSource = (patterns: readonly string[]): string =>
  `^(${patterns.map(globToRegExp).join('|')})$`;

/** The host globs a pattern variable of the file allows. */
const patternsOf = (file: EndpointsFile, variable: string): readonly string[] =>
  file.variables?.[variable]?.patterns ?? [];

/** Option keys of the choices dropdown, with the custom option last. The first is not the default. */
export const choiceOptionKeys = (file: EndpointsFile): [string, ...string[]] => {
  const { choices } = file;
  if (!choices) throw new Error('The endpoints file has no choices.');
  const keys = [
    ...Object.keys(choices.options),
    ...(choices.custom ? [choices.custom.option] : []),
  ];
  return keys as [string, ...string[]];
};

/** The option stored when the config has none. */
export const choiceDefault = (file: EndpointsFile): string => {
  if (!file.choices) throw new Error('The endpoints file has no choices.');
  return file.choices.default;
};

/** Regular expression a custom URL's host must match, from the pattern variable of `choices.custom`. */
export const customHostPattern = (file: EndpointsFile): RegExp => {
  const custom = file.choices?.custom;
  if (!custom) throw new Error('The endpoints file has no custom option.');
  return new RegExp(hostPatternSource(patternsOf(file, custom.variable)), 'i');
};

/** `KEY host` for every listed option, for help text: the host of the option's first server. */
export const describeOptions = (file: EndpointsFile): string => {
  const { choices } = file;
  if (!choices) return '';
  return Object.entries(choices.options)
    .map(([key, { servers, values }]) => {
      const server = file.servers.find(({ id }) => id === servers[0]);
      return server ? `${key} ${hostOf(fill(server.url, values))}` : key;
    })
    .join(', ');
};

interface Config {
  readonly [field: string]: unknown;
}

/**
 * The URL (with the path of the template) of a server, for the option stored in the config. A
 * custom option uses the origin of the URL in the custom field, which must match the allowed
 * host patterns. Without a server id, the first server of the option is used.
 */
export const resolveServerUrl = (
  file: EndpointsFile,
  config: Config | undefined,
  serverId?: string
): string => {
  const { choices } = file;
  if (!choices) {
    const server = file.servers.find(({ id }) => serverId === undefined || id === serverId);
    if (!server) throw new Error(`No server "${serverId ?? ''}" in the endpoints file.`);
    return server.url;
  }
  const stored = config?.[choices.field];
  const key = typeof stored === 'string' ? stored : choices.default;
  const { custom } = choices;
  if (custom && key === custom.option) {
    const value = config?.[custom.field];
    if (typeof value !== 'string' || value === '') {
      throw new Error(`${choices.label} ${custom.option} needs ${custom.field}.`);
    }
    const { origin, hostname, protocol } = new URL(value);
    if (protocol !== 'https:' || !customHostPattern(file).test(hostname)) {
      throw new Error(`${custom.field} is not an allowed host.`);
    }
    return origin;
  }
  const option = choices.options[key];
  if (!option) throw new Error(`${choices.label} "${key}" is not a known option.`);
  const id = serverId ?? option.servers[0];
  if (!option.servers.includes(id)) {
    throw new Error(`${choices.label} "${key}" does not use the server "${id}".`);
  }
  const server = file.servers.find((candidate) => candidate.id === id);
  if (!server) throw new Error(`No server "${id}" in the endpoints file.`);
  return fill(server.url, option.values);
};

const cartesian = (lists: ReadonlyArray<readonly [string, readonly string[]]>): Values[] =>
  lists.reduce<Values[]>(
    (rows, [name, values]) =>
      rows.flatMap((row) => values.map((value) => ({ ...row, [name]: value }))),
    [{}]
  );

/**
 * Every URL the file can produce from listed and chosen values. Servers that depend on a free or
 * pattern variable are left out: their host comes from the user.
 */
export const expandServers = (
  file: EndpointsFile
): Array<{ readonly server: Server; readonly url: string }> => {
  const variables = file.variables ?? {};
  return file.servers.flatMap((server) => {
    const used = usedVariables(server);
    const options = Object.values(file.choices?.options ?? {}).filter(({ servers }) =>
      servers.includes(server.id)
    );
    // Hosts the user supplies (free and pattern variables) cannot be listed.
    const userSupplied = used.some((name) => {
      const declared = variables[name];
      return (
        !declared ||
        !!declared.patterns ||
        declared.label !== undefined ||
        declared.from === 'input'
      );
    });
    if (userSupplied) return [];
    const listed = used
      .filter((name) => variables[name]?.values && !options.some(({ values }) => name in values))
      .map((name) => [name, variables[name].values ?? []] as const);
    const bases: Values[] = options.length > 0 ? options.map(({ values }) => values) : [{}];
    return bases.flatMap((base) =>
      cartesian(listed).map((row) => ({ server, url: fill(server.url, { ...base, ...row }) }))
    );
  });
};

/** The sandbox hosts of the file: every expandable api, mcp or git host, plus the custom URL field. */
export const sandboxFromEndpoints = (file: EndpointsFile): ConnectorSandbox => {
  const hosts = expandServers(file)
    .filter(({ server }) => server.sandbox ?? SANDBOX_PURPOSES.has(server.purpose))
    .map(({ url }) => hostOf(url));
  const custom = file.choices?.custom;
  return {
    hosts: [...new Set(hosts)],
    ...(custom ? { hostsFromConfig: [custom.field] } : {}),
  };
};

/** Each listed option with the host of its first server, or each fixed API host when the file has no choices. */
export const optionHosts = (file: EndpointsFile): Array<{ key: string; host: string }> => {
  const { choices } = file;
  if (!choices) {
    return [
      ...new Set(
        expandServers(file)
          .filter(({ server }) => server.purpose === 'api')
          .map(({ url }) => hostOf(url))
      ),
    ].map((host) => ({ key: host, host }));
  }
  return Object.entries(choices.options).flatMap(([key, { servers, values }]) => {
    const server = file.servers.find(({ id }) => id === servers[0]);
    return server ? [{ key, host: hostOf(fill(server.url, values)) }] : [];
  });
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether the host is under one of the host globs of a pattern variable of the file. */
export const hostInPatterns = (file: EndpointsFile, host: string): boolean =>
  Object.values(file.variables ?? {}).some(
    ({ patterns }) => patterns && new RegExp(hostPatternSource(patterns), 'i').test(host)
  );

export type OptionPlan =
  | { readonly servers: readonly string[]; readonly values: Values }
  | { readonly reason: 'new-domain' | 'no-template' | 'multi-server' };

/**
 * The choice option that would give a vendor host: the server template it fits, with the variable
 * values it implies. A value that no option uses yet is only accepted as one new label under a
 * domain the file already knows (a fixed one, or one a host pattern covers); a new domain is
 * left for a person.
 */
export const planOption = (file: EndpointsFile, host: string): OptionPlan => {
  const { choices } = file;
  const variables = file.variables ?? {};
  if (!choices || Object.values(choices.options).some(({ servers }) => servers.length !== 1)) {
    return { reason: 'multi-server' };
  }
  const known = new Map<string, Set<string>>();
  for (const { values } of Object.values(choices.options)) {
    for (const [name, value] of Object.entries(values)) {
      known.set(name, (known.get(name) ?? new Set()).add(value));
    }
  }
  let newDomain = false;
  const used = new Set(Object.values(choices.options).map(({ servers }) => servers[0]));
  for (const server of file.servers.filter(({ id }) => used.has(id))) {
    const parsed = parseUrlTemplate(server.url);
    const authority = /^https:\/\/([^/:]+)/.exec(server.url)?.[1];
    if (!('parts' in parsed) || !authority) continue;
    const names = usedVariables(server);
    // Only variables a choice sets (chosen or listed ones) can be inferred from a host.
    const settable = names.every((name) => {
      const { patterns, label, from } = variables[name] ?? {};
      return !patterns && label === undefined && from !== 'input';
    });
    if (names.length === 0 || !settable) continue;
    const captures: string[] = [];
    const source = authority
      .split(/(\{[a-z][a-zA-Z0-9]*\})/)
      .map((piece) => {
        const name = /^\{([a-z][a-zA-Z0-9]*)\}$/.exec(piece)?.[1];
        if (!name) return escapeRegExp(piece);
        captures.push(name);
        return '(.+?)';
      })
      .join('');
    const match = new RegExp(`^${source}$`).exec(host);
    if (!match) continue;
    const values: Record<string, string> = {};
    captures.forEach((name, index) => {
      values[name] = match[index + 1];
    });
    const covered = parsed.fixedDomain || hostInPatterns(file, host);
    const acceptable = names.every(
      (name) => known.get(name)?.has(values[name]) || (!values[name].includes('.') && covered)
    );
    if (acceptable) return { servers: [server.id], values };
    newDomain = true;
  }
  return { reason: newDomain ? 'new-domain' : 'no-template' };
};

/** The file with one more choice option. */
export const addOption = (
  file: EndpointsFile,
  key: string,
  option: { readonly servers: readonly string[]; readonly values: Values }
): EndpointsFile => {
  const { choices } = file;
  if (!choices) throw new Error('The endpoints file has no choices.');
  // A listed variable gains the new value.
  const variables = Object.fromEntries(
    Object.entries(file.variables ?? {}).map(([name, variable]) => [
      name,
      variable.values && name in option.values && !variable.values.includes(option.values[name])
        ? { ...variable, values: [...variable.values, option.values[name]] }
        : variable,
    ])
  );
  return defineEndpoints({
    ...file,
    ...(file.variables ? { variables } : {}),
    choices: {
      ...choices,
      options: {
        ...choices.options,
        [key]: { servers: [...option.servers], values: { ...option.values } },
      },
    },
  });
};

/** The URL template of a server in the file, which has no choices; with values filled in. */
export const serverUrl = (file: EndpointsFile, serverId: string, values: Values = {}): string => {
  const server = file.servers.find(({ id: candidate }) => candidate === serverId);
  if (!server) throw new Error(`No server "${serverId}" in the endpoints file.`);
  return fill(server.url, values);
};
