/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { catoRequest, getAccountId } from './client';
import type { ContainerKind } from './queries';
import {
  CONTAINER_LIST,
  containerCreateMutation,
  containerDownloadQuery,
  containerSearchValueQuery,
  containerValuesMutation,
} from './queries';
import type {
  ContainerValueInput,
  CreateContainerInput,
  ListContainersInput,
  ListDestinationsInput,
} from './types';
import {
  ContainerValueInputSchema,
  CreateContainerInputSchema,
  ListContainersInputSchema,
  ListDestinationsInputSchema,
  parseIpRange,
} from './types';

interface ContainerSummary {
  __typename?: string;
  id: string;
  name: string;
  description?: string | null;
  size?: number;
}

const branchKey = (kind: ContainerKind) => (kind === 'FQDN' ? 'fqdn' : 'ipAddressRange');

const typeOf = (typename?: string): ContainerKind | null => {
  if (typename === 'FqdnContainer') return 'FQDN';
  if (typename === 'IpAddressRangeContainer') return 'IP_RANGE';
  return null;
};

/** The value as the API takes it: a host name, or an IPv4 range object. */
const wireValue = (kind: ContainerKind, value: string) => {
  if (kind === 'FQDN') return value;
  const range = parseIpRange(value);
  if ('error' in range) throw new Error(range.error);
  return range;
};

const changeValues = async (
  ctx: ActionContext,
  action: string,
  op: 'addValues' | 'removeValues',
  input: ContainerValueInput
) => {
  const { containerBy, container, containerType, value } = input;
  const data = await catoRequest<Record<string, Record<string, Record<string, unknown>>>>(
    ctx,
    action,
    containerValuesMutation(containerType, op),
    {
      accountId: getAccountId(ctx),
      input: {
        ref: { by: containerBy, input: container },
        values: [wireValue(containerType, value)],
      },
    }
  );
  const payload = data.container?.[branchKey(containerType)]?.[op] as
    | { container?: ContainerSummary }
    | undefined;
  if (!payload?.container) {
    throw new Error(`${action}: the Cato API returned no container`);
  }
  const { id, name, size } = payload.container;
  return { container: { id, name, size }, containerType, value };
};

/**
 * Decodes a downloaded container file (base64). The format is not documented, so values are
 * split on new lines, commas and white space and a first line that is not a value is dropped.
 */
export const decodeContainerFile = (kind: ContainerKind, encodedFile: string): string[] => {
  const text = Buffer.from(encodedFile, 'base64').toString('utf8');
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  const looksLikeValue = (line: string) =>
    kind === 'FQDN' ? line.includes('.') : /^\s*\d/.test(line);
  if (lines.length > 0 && !looksLikeValue(lines[0])) {
    lines.shift();
  }
  return lines.flatMap((line) => line.split(/[\s,]+/)).filter((item) => item !== '');
};

const listDestinations = async (ctx: ActionContext, input: ListDestinationsInput) => {
  const action = 'listDestinations';
  const { containerBy, container, containerType, value } = input;
  const accountId = getAccountId(ctx);
  const key = branchKey(containerType);
  if (value === undefined) {
    const data = await catoRequest<Record<string, Record<string, Record<string, unknown>>>>(
      ctx,
      action,
      containerDownloadQuery(containerType),
      { accountId, input: { by: containerBy, input: container } }
    );
    const file = data.container?.[key]?.downloadFile as
      | { id: string; name: string; encodedFile: string }
      | undefined;
    if (!file) {
      throw new Error(`${action}: the Cato API returned no container file`);
    }
    const destinations = decodeContainerFile(containerType, file.encodedFile);
    return {
      container: { id: file.id, name: file.name },
      containerType,
      valueFound: null,
      destinations,
      count: destinations.length,
    };
  }
  const field = containerType === 'FQDN' ? 'searchFqdn' : 'searchIpAddressRange';
  const data = await catoRequest<Record<string, Record<string, Record<string, unknown>>>>(
    ctx,
    action,
    containerSearchValueQuery(containerType),
    { accountId, value: wireValue(containerType, value) }
  );
  const holders = (data.container?.[key]?.[field] as { containers: ContainerSummary[] }).containers;
  const wanted = container.toLowerCase();
  const match = holders.find((item) =>
    containerBy === 'ID' ? item.id === container : item.name.toLowerCase() === wanted
  );
  return {
    container: match
      ? { id: match.id, name: match.name }
      : containerBy === 'ID'
        ? { id: container, name: null }
        : { id: null, name: container },
    containerType,
    valueFound: Boolean(match),
    destinations: match ? [value] : [],
    count: match ? 1 : 0,
  };
};

export const containerActions: ConnectorSpec['actions'] = {
  addDestination: {
    isTool: false,
    scope: 'write',
    description:
      'Add one domain (FQDN container) or one IPv4 address or from-to range (IP_RANGE container) to an existing Cato container. A firewall rule that uses the container as a destination then blocks it; the Cato remediation guide says container changes need no policy publish, and this action does not publish. Returns the container id, name and size. Reverse with removeDestination.',
    input: ContainerValueInputSchema,
    handler: async (ctx, input: ContainerValueInput) =>
      changeValues(ctx, 'addDestination', 'addValues', input),
  },

  removeDestination: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove one domain or IPv4 address/range from a Cato container (reverses addDestination). For IP_RANGE give the same from-to range that is stored. Returns the container id, name and size.',
    input: ContainerValueInputSchema,
    handler: async (ctx, input: ContainerValueInput) =>
      changeValues(ctx, 'removeDestination', 'removeValues', input),
  },

  listContainers: {
    isTool: true,
    scope: 'read',
    description:
      'List Cato IP range and FQDN containers (block lists). Give container (with containerBy) to find one, containerType to keep one kind, or nothing to list all. Returns containers[] with id, name, description, size and type. An unknown name returns an empty list.',
    input: ListContainersInputSchema,
    handler: async (ctx, input: ListContainersInput) => {
      const data = await catoRequest<{
        container?: { list?: { containers?: ContainerSummary[] } };
      }>(ctx, 'listContainers', CONTAINER_LIST, {
        accountId: getAccountId(ctx),
        input: {
          refs: input.container ? [{ by: input.containerBy, input: input.container }] : [],
          types: input.containerType ? [input.containerType] : [],
        },
      });
      const containers = (data.container?.list?.containers ?? []).map(
        ({ __typename, id, name, description, size }) => ({
          id,
          name,
          description: description ?? null,
          size: size ?? null,
          type: typeOf(__typename),
        })
      );
      return { count: containers.length, containers };
    },
  },

  listDestinations: {
    isTool: true,
    scope: 'read',
    description:
      'Return every member of one Cato container in one response as destinations[] with count (valueFound is null). For a large container give value instead: it only checks whether that domain or IPv4 address/range is in the container and returns valueFound. valueFound false also covers a container that does not exist; check the container with listContainers first.',
    input: ListDestinationsInputSchema,
    handler: async (ctx, input: ListDestinationsInput) => listDestinations(ctx, input),
  },

  createContainer: {
    isTool: false,
    scope: 'write',
    description:
      'Create an empty Cato container of type FQDN or IP_RANGE. It has no effect until a firewall rule uses it as a destination. A duplicate name fails with the Cato error. Returns the new container id, name and type.',
    input: CreateContainerInputSchema,
    handler: async (ctx, input: CreateContainerInput) => {
      const { name, containerType, description } = input;
      const data = await catoRequest<Record<string, Record<string, Record<string, unknown>>>>(
        ctx,
        'createContainer',
        containerCreateMutation(containerType),
        { accountId: getAccountId(ctx), input: { name, description, values: [] } }
      );
      const created = (
        data.container?.[branchKey(containerType)]?.createFromList as
          | { container?: ContainerSummary }
          | undefined
      )?.container;
      if (!created) {
        throw new Error('createContainer: the Cato API returned no container');
      }
      return {
        container: {
          id: created.id,
          name: created.name,
          description: created.description ?? null,
          size: created.size ?? 0,
          type: containerType,
        },
      };
    },
  },
};
