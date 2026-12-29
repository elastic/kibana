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

const HOST_VALUE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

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

/** Option keys of the combinations dropdown, with the custom option last. The first is not the default. */
export const combinationOptionKeys = (file: EndpointsFile): [string, ...string[]] => {
  const { combinations } = file;
  if (!combinations) throw new Error('The endpoints file has no combinations.');
  const keys = [
    ...Object.keys(combinations.options),
    ...(combinations.custom ? [combinations.custom.option] : []),
  ];
  return keys as [string, ...string[]];
};

/** The option stored when the config has none. */
export const combinationDefault = (file: EndpointsFile): string => {
  if (!file.combinations) throw new Error('The endpoints file has no combinations.');
  return file.combinations.default;
};

/** Regular expression a custom URL's host must match, from the pattern variable of `combinations.custom`. */
export const customHostPattern = (file: EndpointsFile): RegExp => {
  const custom = file.combinations?.custom;
  if (!custom) throw new Error('The endpoints file has no custom option.');
  return new RegExp(hostPatternSource(patternsOf(file, custom.variable)), 'i');
};

/** `KEY host` for every listed option, for help text: the host of the option's first server. */
export const describeOptions = (file: EndpointsFile): string => {
  const { combinations } = file;
  if (!combinations) return '';
  return Object.entries(combinations.options)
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
  const { combinations } = file;
  if (!combinations) {
    const server = file.servers.find(({ id }) => serverId === undefined || id === serverId);
    if (!server) throw new Error(`No server "${serverId ?? ''}" in the endpoints file.`);
    return server.url;
  }
  const stored = config?.[combinations.field];
  const key = typeof stored === 'string' ? stored : combinations.default;
  const { custom } = combinations;
  if (custom && key === custom.option) {
    const value = config?.[custom.field];
    if (typeof value !== 'string' || value === '') {
      throw new Error(`${combinations.label} ${custom.option} needs ${custom.field}.`);
    }
    const { origin, hostname, protocol } = new URL(value);
    if (protocol !== 'https:' || !customHostPattern(file).test(hostname)) {
      throw new Error(`${custom.field} is not an allowed host.`);
    }
    return origin;
  }
  const option = combinations.options[key];
  if (!option) throw new Error(`${combinations.label} "${key}" is not a known option.`);
  const id = serverId ?? option.servers[0];
  if (!option.servers.includes(id)) {
    throw new Error(`${combinations.label} "${key}" does not use the server "${id}".`);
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
    const options = Object.values(file.combinations?.options ?? {}).filter(({ servers }) =>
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
  const custom = file.combinations?.custom;
  // Config fields that hold a whole URL are read at run time.
  const fromConfig = (file.fromConfig ?? [])
    .filter(({ in: where, kind }) => where === 'config' && kind === 'url')
    .map(({ field }) => field);
  const fields = [...new Set([...(custom ? [custom.field] : []), ...fromConfig])];
  return {
    hosts: [...new Set(hosts)],
    ...(fields.length > 0 ? { hostsFromConfig: fields } : {}),
  };
};

/** Each listed option with the host of its first server, or each fixed API host when the file has no combinations. */
export const optionHosts = (file: EndpointsFile): Array<{ key: string; host: string }> => {
  const { combinations } = file;
  if (!combinations) {
    return [
      ...new Set(
        expandServers(file)
          .filter(({ server }) => server.purpose === 'api')
          .map(({ url }) => hostOf(url))
      ),
    ].map((host) => ({ key: host, host }));
  }
  return Object.entries(combinations.options).flatMap(([key, { servers, values }]) => {
    const server = file.servers.find(({ id }) => id === servers[0]);
    return server ? [{ key, host: hostOf(fill(server.url, values)) }] : [];
  });
};

/**
 * The fixed text around a free variable in the host of a server, for a form that shows
 * `https://[subdomain].zendesk.com`: what comes before it (the scheme and any labels) and what
 * follows it up to the end of the host.
 */
export const hostAffixes = (
  file: EndpointsFile,
  serverId: string,
  variable: string
): { prepend: string; append: string } => {
  const url = file.servers.find(({ id }) => id === serverId)?.url;
  if (!url) throw new Error(`No server "${serverId}".`);
  const origin = /^https:\/\/[^/]+/.exec(url)?.[0] ?? '';
  const token = `{${variable}}`;
  const at = origin.indexOf(token);
  if (at < 0) throw new Error(`{${variable}} is not in the host of the server "${serverId}".`);
  return { prepend: origin.slice(0, at), append: origin.slice(at + token.length) };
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
 * The combination option that would give a vendor host: the server template it fits, with the variable
 * values it implies. A value that no option uses yet is only accepted as one new label under a
 * domain the file already knows (a fixed one, or one a host pattern covers); a new domain is
 * left for a person.
 */
export const planOption = (file: EndpointsFile, host: string): OptionPlan => {
  const { combinations } = file;
  const variables = file.variables ?? {};
  if (
    !combinations ||
    Object.values(combinations.options).some(({ servers }) => servers.length !== 1)
  ) {
    return { reason: 'multi-server' };
  }
  const known = new Map<string, Set<string>>();
  for (const { values } of Object.values(combinations.options)) {
    for (const [name, value] of Object.entries(values)) {
      known.set(name, (known.get(name) ?? new Set()).add(value));
    }
  }
  let newDomain = false;
  const used = new Set(Object.values(combinations.options).map(({ servers }) => servers[0]));
  for (const server of file.servers.filter(({ id }) => used.has(id))) {
    const parsed = parseUrlTemplate(server.url);
    const authority = /^https:\/\/([^/:]+)/.exec(server.url)?.[1];
    if (!('parts' in parsed) || !authority) continue;
    const names = usedVariables(server);
    // Only variables a combination sets (chosen or listed ones) can be inferred from a host.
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

/** The file with one more combination option. */
export const addOption = (
  file: EndpointsFile,
  key: string,
  option: { readonly servers: readonly string[]; readonly values: Values }
): EndpointsFile => {
  const { combinations } = file;
  if (!combinations) throw new Error('The endpoints file has no combinations.');
  // A listed variable gains the new value.
  const variables = Object.fromEntries(
    Object.entries(file.variables ?? {}).map(([name, variable]) => [
      name,
      variable.values && name in option.values && !variable.values.includes(option.values[name])
        ? { ...variable, values: [...variable.values, option.values[name]] }
        : variable,
    ])
  );
  // The file is already merged: its included servers and variables are in it, so `include` goes.
  const { include: _merged, ...merged } = file;
  return defineEndpoints({
    ...merged,
    ...(file.variables ? { variables } : {}),
    combinations: {
      ...combinations,
      options: {
        ...combinations.options,
        [key]: { servers: [...option.servers], values: { ...option.values } },
      },
    },
  });
};

// A DNS label, or the part of one a variable fills (`api-{id}`).
const LABEL_VALUE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i;

const checkVariableValue = (
  file: EndpointsFile,
  name: string,
  value: string,
  position: 'host' | 'label' | 'path'
): void => {
  const declared = file.variables?.[name];
  const fail = (why: string): never => {
    throw new Error(`"${value}" is not valid for {${name}}: ${why}.`);
  };
  if (!declared) return fail('it is not declared');
  if (declared.values) {
    if (!declared.values.includes(value)) fail('it is not one of the listed values');
    return;
  }
  if (declared.patterns) {
    if (!new RegExp(hostPatternSource(declared.patterns), 'i').test(value)) {
      fail('the host is not allowed');
    }
    return;
  }
  const isFree = declared.label !== undefined || declared.from === 'input';
  if (!isFree) return;
  if (position === 'path') {
    if (!/^[A-Za-z0-9._~-]+$/.test(value)) fail('it is not one path segment');
  } else if (declared.labels === 'many') {
    if (!HOST_VALUE.test(value)) fail('it is not a host name');
  } else if (!LABEL_VALUE.test(value)) {
    fail('it is not one DNS label');
  }
  if (declared.match && !new RegExp(declared.match).test(value)) fail('it does not match');
};

/**
 * The URL of a server of the file with the values of its variables filled in. Free values are
 * checked first: one DNS label (or one path segment, or several labels where the variable says
 * so), so a value such as `evil.example#` cannot move the host. Variables a combination sets
 * come from `resolveServerUrl`, not from here.
 */
export const serverUrl = (file: EndpointsFile, serverId: string, values: Values = {}): string => {
  const server = file.servers.find(({ id: candidate }) => candidate === serverId);
  if (!server) throw new Error(`No server "${serverId}" in the endpoints file.`);
  const parsed = parseUrlTemplate(server.url);
  if ('parts' in parsed) {
    for (const { variable, position } of parsed.parts) {
      const value = values[variable];
      if (value === undefined) throw new Error(`{${variable}} needs a value for "${serverId}".`);
      checkVariableValue(file, variable, value, position);
    }
  }
  return fill(server.url, values);
};
