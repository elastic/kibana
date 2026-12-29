/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { SHARED_SETS } from './shared_sets';
import { parseUrlTemplate, type TemplatePart } from './url_template';

const ID = /^[a-z][a-zA-Z0-9]*$/;
// A host made of DNS labels, such as `qualys.co.uk`: what a listed host value may be.
const HOST_VALUE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
// One path segment's unreserved characters: what a listed path value may be.
const SEGMENT_VALUE = /^[A-Za-z0-9._~-]+$/;
// A host glob: `*.` and at least two fixed labels, so a pattern never covers a bare TLD.
const HOST_GLOB = /^\*\.[a-z0-9-]+(\.[a-z0-9-]+)+$/;

const id = lazySchema(() => z.string().regex(ID).max(64));
const purpose = lazySchema(() =>
  z.enum(['api', 'token', 'authorize', 'mcp', 'graphql', 'download', 'git'])
);
const match = lazySchema(() =>
  z
    .string()
    .max(512)
    .refine((source) => source.startsWith('^') && source.endsWith('$'), 'Anchor it with ^ and $.')
    .refine((source) => {
      try {
        return new RegExp(source) instanceof RegExp;
      } catch {
        return false;
      }
    }, 'Not a valid regular expression.')
);

const variableSchema = lazySchema(() =>
  z
    .object({
      label: z.string().min(1).max(100).optional().describe('Form label of a free variable.'),
      values: z
        .array(z.string().min(1).max(253))
        .min(1)
        .max(100)
        .optional()
        .describe('Listed values; a dropdown of its own unless combinations set the variable.'),
      labels: z
        .enum(['one', 'many'])
        .optional()
        .describe('A free host variable is one DNS label (default) or several.'),
      match: match.optional().describe('Anchored regular expression a free value must also match.'),
      patterns: z
        .array(z.string().regex(HOST_GLOB).max(253))
        .min(1)
        .max(32)
        .optional()
        .describe('Host globs (*.vendor.com) a whole-host variable must match.'),
      from: z
        .enum(['config', 'input'])
        .optional()
        .describe('Where a free value comes from: connector config (default) or action input.'),
    })
    .strict()
    .describe(
      'A variable in server URLs. Listed (values), pattern (patterns), free (label, or from input) or, with none of these, set only by combinations.'
    )
);

const serverSchema = lazySchema(() =>
  z
    .object({
      id,
      url: z
        .string()
        .min(1)
        .max(512)
        .describe(
          'https:// URL template. A variable is the whole host, a whole label, part of a label (api-{id}) or a whole path segment.'
        ),
      purpose,
      authTypes: z
        .array(z.string().min(1).max(100))
        .min(1)
        .max(20)
        .optional()
        .describe('Only used with these auth types.'),
      sandbox: z
        .boolean()
        .optional()
        .describe('Include the host in sandbox.hosts (default: true for api, mcp and git).'),
      vendorServed: z
        .literal(true)
        .optional()
        .describe(
          'The vendor serves every host of this template, even on a public suffix (S3 buckets).'
        ),
    })
    .strict()
);

const combinationsSchema = lazySchema(() =>
  z
    .object({
      field: id.describe('Config field the chosen option is stored in.'),
      label: z.string().min(1).max(100),
      default: z.string().min(1).max(64),
      options: z.record(
        z.string().min(1).max(64),
        z
          .object({
            label: z.string().min(1).max(100).optional(),
            servers: z.array(id).min(1).max(20),
            values: z.record(id, z.string().min(1).max(253)),
          })
          .strict()
      ),
      custom: z
        .object({
          option: z.string().min(1).max(64).describe('Key of the option, as stored in the field.'),
          label: z.string().min(1).max(100),
          field: id.describe('Config field holding the URL, shown for this option only.'),
          variable: id,
        })
        .strict()
        .optional()
        .describe('An extra option that reveals a URL field checked against a pattern variable.'),
    })
    .strict()
);

const configHostSchema = lazySchema(() =>
  z
    .object({
      field: id,
      in: z.enum(['config', 'secrets']),
      kind: z.enum(['url', 'url_list', 'host', 'connection_string']),
      schemes: z
        .array(
          z
            .string()
            .regex(/^[a-z][a-z0-9+.-]*$/)
            .max(32)
        )
        .min(1)
        .max(10)
        .optional(),
      portField: id.optional(),
      purpose,
    })
    .strict()
);

const runtimeHostSchema = lazySchema(() =>
  z
    .object({
      id,
      purpose,
      pattern: z.string().regex(HOST_GLOB).max(253).optional(),
      sameOriginAs: id.optional(),
      reason: z.string().min(1).max(500),
    })
    .strict()
);

const driftSourceSchema = lazySchema(() =>
  z
    .object({
      url: z.url({ protocol: /^https$/ }).max(2048),
      extractor: z
        .string()
        .regex(/^[a-z][a-z0-9-]*$/)
        .max(64),
      accepted: z
        .object({
          extra: z.array(z.string().min(1).max(253)).max(100).optional(),
          missing: z.array(z.string().min(1).max(253)).max(100).optional(),
          reason: z.string().min(1).max(500),
        })
        .strict()
        .optional(),
    })
    .strict()
);

/** The structure of a connector's `endpoints.json`, without the rules that relate its parts. */
export const endpointsFileShape = lazySchema(() =>
  z
    .object({
      $schema: z.string().max(512).optional(),
      include: z
        .array(
          z
            .string()
            .regex(/^[a-z][a-z0-9_]*$/)
            .max(64)
        )
        .max(20)
        .optional()
        .describe('Shared server sets, such as microsoft_login, merged into this file.'),
      variables: z.record(id, variableSchema).optional().describe('Variables used in server URLs.'),
      servers: z
        .array(serverSchema)
        .max(64)
        .describe('Every host the connector calls with a fixed or templated URL.'),
      combinations: combinationsSchema
        .optional()
        .describe('Named combinations of variable values, shown as one dropdown.'),
      fromConfig: z
        .array(configHostSchema)
        .max(20)
        .optional()
        .describe('Config or auth fields that hold a whole host the user enters.'),
      runtime: z
        .array(runtimeHostSchema)
        .max(20)
        .optional()
        .describe(
          'Hosts that only exist in vendor responses or action input; never shown in the form.'
        ),
      source: driftSourceSchema
        .optional()
        .describe('Where the drift check compares this list with the vendor.'),
    })
    .strict()
);

export type EndpointsFile = z.infer<typeof endpointsFileShape>;
export type EndpointVariable = z.infer<typeof variableSchema>;

type VariableKind = 'listed' | 'pattern' | 'free' | 'chosen';

const kindOf = ({ values, patterns, label, from }: EndpointVariable): VariableKind | undefined => {
  const kinds: VariableKind[] = [
    ...(values ? (['listed'] as const) : []),
    ...(patterns ? (['pattern'] as const) : []),
    ...(label !== undefined || from === 'input' ? (['free'] as const) : []),
  ];
  if (kinds.length > 1) return undefined;
  return kinds[0] ?? 'chosen';
};

interface Usage {
  readonly server: string;
  readonly part: TemplatePart;
}

type Issue = (message: string, path: ReadonlyArray<string | number>) => void;

const checkServers = (file: EndpointsFile, issue: Issue): Map<string, Usage[]> => {
  const { servers, variables = {} } = file;
  const usages = new Map<string, Usage[]>();
  servers.forEach(({ id: serverId, url, vendorServed }, index) => {
    const parsed = parseUrlTemplate(url);
    if ('error' in parsed) {
      issue(parsed.error, ['servers', index, 'url']);
      return;
    }
    for (const part of parsed.parts) {
      const variable = variables[part.variable];
      if (!variable) {
        issue(`{${part.variable}} is not declared in variables.`, ['servers', index, 'url']);
        continue;
      }
      usages.set(part.variable, [...(usages.get(part.variable) ?? []), { server: serverId, part }]);
      const kind = kindOf(variable);
      if (kind === 'pattern' && part.position !== 'host') {
        issue(`{${part.variable}} has patterns, so it must be the whole host.`, [
          'servers',
          index,
          'url',
        ]);
      }
      if (kind !== 'free') continue;
      if (part.position === 'host') {
        issue(
          `{${part.variable}} is free, so it cannot be the whole host: use patterns or fromConfig.`,
          ['servers', index, 'url']
        );
      } else if (part.position === 'label' && !parsed.fixedDomain && !vendorServed) {
        issue(
          `{${part.variable}} is free, so the last two labels of the host must be fixed (or the server vendorServed).`,
          ['servers', index, 'url']
        );
      } else if (part.position === 'path' && !part.whole) {
        issue(`{${part.variable}} is free, so it must be a whole path segment.`, [
          'servers',
          index,
          'url',
        ]);
      }
      if (variable.labels === 'many' && part.position !== 'label') {
        issue(`{${part.variable}} spans several labels, so it can only be used in the host.`, [
          'variables',
          part.variable,
          'labels',
        ]);
      }
    }
  });
  return usages;
};

const checkValue = (
  value: string,
  name: string,
  usages: readonly Usage[],
  path: ReadonlyArray<string | number>,
  issue: Issue
): void => {
  for (const { part } of usages) {
    const valid =
      part.position === 'path'
        ? SEGMENT_VALUE.test(value)
        : HOST_VALUE.test(value) &&
          (part.position === 'host' || part.whole || !value.includes('.'));
    if (!valid) {
      issue(`"${value}" is not a valid value for {${name}} where ${part.position} uses it.`, path);
      return;
    }
  }
};

const checkCombinations = (
  file: EndpointsFile,
  usages: ReadonlyMap<string, readonly Usage[]>,
  issue: Issue
): void => {
  const { combinations, servers, variables = {} } = file;
  if (!combinations) return;
  const serverIds = new Set(servers.map(({ id: serverId }) => serverId));
  if (!(combinations.default in combinations.options)) {
    issue(`The default "${combinations.default}" is not an option.`, ['combinations', 'default']);
  }
  for (const [name, { servers: chosen, values }] of Object.entries(combinations.options)) {
    for (const serverId of chosen) {
      if (!serverIds.has(serverId)) {
        issue(`No server has the id "${serverId}".`, ['combinations', 'options', name, 'servers']);
      }
    }
    for (const [variable, value] of Object.entries(values)) {
      const declared = variables[variable];
      if (!declared) {
        issue(`{${variable}} is not declared in variables.`, [
          'combinations',
          'options',
          name,
          'values',
        ]);
        continue;
      }
      const kind = kindOf(declared);
      if (kind === 'free' || kind === 'pattern') {
        issue(`{${variable}} is ${kind}, so a combination cannot set it.`, [
          'combinations',
          'options',
          name,
          'values',
          variable,
        ]);
      }
      if (declared.values && !declared.values.includes(value)) {
        issue(`"${value}" is not one of the values of {${variable}}.`, [
          'combinations',
          'options',
          name,
          'values',
          variable,
        ]);
      }
      checkValue(
        value,
        variable,
        usages.get(variable) ?? [],
        ['combinations', 'options', name, 'values', variable],
        issue
      );
    }
    // Each server the option uses must get every variable a combination has to set.
    for (const serverId of chosen) {
      for (const [variable, uses] of usages) {
        const needed =
          variables[variable] &&
          kindOf(variables[variable]) === 'chosen' &&
          uses.some(({ server }) => server === serverId);
        if (needed && !(variable in values)) {
          issue(`Server "${serverId}" needs {${variable}}, which the option does not set.`, [
            'combinations',
            'options',
            name,
            'values',
          ]);
        }
      }
    }
  }
  if (combinations.custom) {
    const { variable, option } = combinations.custom;
    if (option in combinations.options) {
      issue(`The custom option "${option}" is also a listed option.`, [
        'combinations',
        'custom',
        'option',
      ]);
    }
    if (!variables[variable] || kindOf(variables[variable]) !== 'pattern') {
      issue(`{${variable}} must be a declared variable with patterns.`, [
        'combinations',
        'custom',
        'variable',
      ]);
    }
  }
};

/**
 * Adds the servers and variables of the shared sets the file includes, ahead of its own, so
 * every rule below sees the whole file. A variable two sets or a set and the file declare must be
 * declared the same way; a server id may be declared once.
 */
const mergeIncludes = (
  file: EndpointsFile,
  context: z.core.$RefinementCtx<EndpointsFile>
): EndpointsFile => {
  const { include = [] } = file;
  const fail = (message: string): void => {
    context.issues.push({ code: 'custom', message, input: file, path: ['include'] });
  };
  const variables: Record<string, EndpointVariable> = {};
  const servers: EndpointsFile['servers'] = [];
  let inheritedSource: EndpointsFile['source'];
  for (const name of include) {
    const set = SHARED_SETS[name];
    if (!set) {
      fail(`No shared set named "${name}".`);
      continue;
    }
    for (const [variable, declared] of Object.entries(set.variables ?? {})) {
      const known = variables[variable];
      if (known && JSON.stringify(known) !== JSON.stringify(declared)) {
        fail(`The shared sets declare {${variable}} differently.`);
      }
      variables[variable] = declared as EndpointVariable;
    }
    servers.push(...(set.servers as EndpointsFile['servers']));
    inheritedSource ??= set.source as EndpointsFile['source'];
  }
  for (const [variable, declared] of Object.entries(file.variables ?? {})) {
    const known = variables[variable];
    if (known && JSON.stringify(known) !== JSON.stringify(declared)) {
      fail(`{${variable}} is declared differently in the file and in a shared set.`);
    }
  }
  const source = file.source ?? (file.combinations ? undefined : inheritedSource);
  return include.length === 0
    ? file
    : {
        ...file,
        variables: { ...variables, ...file.variables },
        servers: [...servers, ...file.servers],
        // The file's own source wins; otherwise the first included set that has one. A file with
        // combinations names its options, which a set's host-keyed source cannot match.
        ...(source ? { source } : {}),
      };
};

const checkEndpointsFile = (file: EndpointsFile, context: z.RefinementCtx): void => {
  const issue: Issue = (message, path) =>
    context.addIssue({ code: 'custom', message, path: [...path] });
  const { servers, variables = {}, combinations, fromConfig = [], runtime = [] } = file;

  const ids = [...servers, ...runtime].map(({ id: entryId }) => entryId);
  for (const duplicate of new Set(ids.filter((entryId, index) => ids.indexOf(entryId) !== index))) {
    issue(`The id "${duplicate}" is used more than once.`, ['servers']);
  }
  for (const [name, variable] of Object.entries(variables)) {
    if (!kindOf(variable)) {
      issue('A variable is listed, pattern or free: give only one of values, patterns and label.', [
        'variables',
        name,
      ]);
    }
  }

  const usages = checkServers(file, issue);
  for (const name of Object.keys(variables)) {
    if (!usages.has(name)) issue(`{${name}} is not used by any server.`, ['variables', name]);
  }
  for (const [name, { values }] of Object.entries(variables)) {
    values?.forEach((value, index) =>
      checkValue(value, name, usages.get(name) ?? [], ['variables', name, 'values', index], issue)
    );
  }
  checkCombinations(file, usages, issue);

  // A server with a variable only combinations set is only reachable through a combination.
  const chosenServers = new Set(
    Object.values(combinations?.options ?? {}).flatMap((option) => option.servers)
  );
  for (const [name, uses] of usages) {
    if (variables[name] && kindOf(variables[name]) === 'chosen') {
      for (const { server } of uses) {
        if (!chosenServers.has(server)) {
          issue(
            `Server "${server}" uses {${name}}, which only combinations set, but no combination uses it.`,
            ['variables', name]
          );
        }
      }
    }
  }

  const fields = fromConfig.map(({ field }) => field);
  for (const duplicate of new Set(
    fields.filter((field, index) => fields.indexOf(field) !== index)
  )) {
    issue(`The field "${duplicate}" is listed more than once.`, ['fromConfig']);
  }
  fromConfig.forEach(({ kind, portField }, index) => {
    if (portField && kind !== 'host') {
      issue('portField only goes with kind "host".', ['fromConfig', index, 'portField']);
    }
  });

  // A runtime host can sit on the origin of a declared server or of a URL the user enters.
  const sameOriginTargets = new Set([...servers.map(({ id: serverId }) => serverId), ...fields]);
  runtime.forEach(({ pattern, sameOriginAs }, index) => {
    if ((pattern === undefined) === (sameOriginAs === undefined)) {
      issue('Give exactly one of pattern and sameOriginAs.', ['runtime', index]);
    }
    if (sameOriginAs && !sameOriginTargets.has(sameOriginAs)) {
      issue(`No server has the id "${sameOriginAs}", and no fromConfig entry has that field.`, [
        'runtime',
        index,
        'sameOriginAs',
      ]);
    }
  });
};

/** The schema of a connector's `endpoints.json`, with the rules that relate its parts. */
export const endpointsFileSchema = lazySchema(() =>
  endpointsFileShape.transform(mergeIncludes).superRefine(checkEndpointsFile)
);
