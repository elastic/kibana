/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  asObject,
  configRequest,
  deleteNode,
  entryXpath,
  getEntry,
  asArray,
  listConfigWindow,
  objectXpath,
  opRequest,
  scopeParams,
  windowResult,
  writeResult,
  xmlEscape,
} from './client';
import { DEFAULT_LIST_LIMIT } from './constants';
import {
  CreateEdlInputSchema,
  EdlByNameInputSchema,
  EdlEntriesInputSchema,
  EdlOpInputSchema,
  EditEdlInputSchema,
} from './edl_types';
import type {
  CreateEdlInput,
  EdlByNameInput,
  EdlEntriesInput,
  EdlOpInput,
  EditEdlInput,
} from './edl_types';
import { SharedOnlyInputSchema } from './address_types';
import type { SharedOnlyInput } from './address_types';

const listXpath = (ctx: ActionContext, action: string, shared?: boolean) =>
  `${objectXpath(ctx, action, shared)}/external-list`;

/** `<TYPE><url>U</url><recurring><I/></recurring>[<description>D</description>]</TYPE>` */
const typeXml = (input: CreateEdlInput | EditEdlInput): string =>
  `<${input.listType}><url>${xmlEscape(input.sourceUrl)}</url><recurring><${
    input.recurring ?? 'hourly'
  }/></recurring>${
    input.description ? `<description>${xmlEscape(input.description)}</description>` : ''
  }</${input.listType}>`;

/** `<request><system><external-list><VERB><type><TYPE><name>N</name></TYPE></type>...` */
const edlOpCmd = (verb: 'refresh' | 'show', input: EdlOpInput, windowXml = ''): string =>
  `<request><system><external-list><${verb}><type><${
    input.listType
  }><name>${xmlEscape(input.name)}</name>${windowXml}</${
    input.listType
  }></type></${verb}></external-list></system></request>`;

export const edlActions: ConnectorSpec['actions'] = {
  createEdl: {
    isTool: false,
    scope: 'destroy',
    description:
      'Create an external dynamic list in the candidate configuration: listType ip, domain or url with an https sourceUrl, or predefined-ip with the name of a predefined IP list as sourceUrl (for example panw-highrisk-ip-list), and a refresh interval. Needs one commit (and push on Panorama) before rules can use it.',
    input: CreateEdlInputSchema,
    handler: async (ctx, input: CreateEdlInput) => {
      const response = await configRequest(ctx, 'createEdl', 'set', {
        xpath: entryXpath(listXpath(ctx, 'createEdl', input.shared), input.name),
        element: `<type>${typeXml(input)}</type>`,
      });
      return { ...writeResult(response), name: input.name };
    },
  },

  editEdl: {
    isTool: false,
    scope: 'destroy',
    description:
      'Edit an external dynamic list in the candidate configuration, one call. Replaces the type and settings of the list: send listType, sourceUrl and every value to keep. Like createEdl, a name that does not exist creates the list. Takes effect after commit.',
    input: EditEdlInputSchema,
    handler: async (ctx, input: EditEdlInput) => {
      // The edit replaces the whole type node, so a new listType does not leave the old one beside it.
      const response = await configRequest(ctx, 'editEdl', 'edit', {
        xpath: `${entryXpath(listXpath(ctx, 'editEdl', input.shared), input.name)}/type`,
        element: `<type>${typeXml(input)}</type>`,
      });
      return writeResult(response);
    },
  },

  refreshEdl: {
    isTool: false,
    scope: 'write',
    description:
      'Re-import an external dynamic list from its source URL now (no commit; the list must be in the running configuration). On Panorama it runs on the managed firewall named by the connection; on a firewall in the virtual system of the connection. Returns the device status and message. A refresh of the same list while one is running fails with the device error.',
    input: EdlOpInputSchema,
    handler: async (ctx, input: EdlOpInput) =>
      writeResult(await opRequest(ctx, 'refreshEdl', edlOpCmd('refresh', input), scopeParams(ctx))),
  },

  listEdls: {
    isTool: true,
    scope: 'read',
    description:
      'List the external dynamic lists (candidate configuration) of the connection (or shared). Returns truncated and entry[]: at most limit entries (default 25) from offset; truncated is true when more lists follow.',
    input: SharedOnlyInputSchema,
    handler: async (ctx, input: SharedOnlyInput) =>
      listConfigWindow(ctx, 'listEdls', listXpath(ctx, 'listEdls', input.shared), input),
  },

  getEdl: {
    isTool: true,
    scope: 'read',
    description:
      'Get one external dynamic list (candidate configuration) by name. Returns entry, or no entry when it does not exist.',
    input: EdlByNameInputSchema,
    handler: async (ctx, input: EdlByNameInput) => {
      const entry = await getEntry(
        ctx,
        'getEdl',
        entryXpath(listXpath(ctx, 'getEdl', input.shared), input.name)
      );
      return entry ? { entry } : {};
    },
  },

  deleteEdl: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an external dynamic list from the candidate configuration. Fails while a rule uses it. Returns outcome deleted or notFound. Takes effect after commit.',
    input: EdlByNameInputSchema,
    handler: async (ctx, input: EdlByNameInput) =>
      deleteNode(
        ctx,
        'deleteEdl',
        entryXpath(listXpath(ctx, 'deleteEdl', input.shared), input.name)
      ),
  },

  getEdlEntries: {
    isTool: true,
    scope: 'read',
    description:
      'Show the entries the firewall last downloaded for an external dynamic list (running configuration). On Panorama it runs on the managed firewall named by the connection; on a firewall in the virtual system of the connection. Returns name, total-valid, total-ignored and total-invalid as the device reports them, and the valid entries as truncated and entry[]: at most limit entries (default 25) from offset; truncated is true when more follow.',
    input: EdlEntriesInputSchema,
    handler: async (ctx, input: EdlEntriesInput) => {
      const { offset = 0, limit = DEFAULT_LIST_LIMIT } = input;
      // Without num-records the device shows only the first 100 entries. anchor counts from 1; one
      // entry more than the limit is asked for, to tell whether more follow.
      const response = await opRequest(
        ctx,
        'getEdlEntries',
        edlOpCmd(
          'show',
          input,
          `<num-records>${limit + 1}</num-records><anchor>${offset + 1}</anchor>`
        ),
        scopeParams(ctx)
      );
      // <external-list><name/><total-valid/>...<valid-members><member/>...</valid-members></external-list>
      const { 'valid-members': validMembers, ...list } = asObject(
        asObject(response.result)['external-list']
      );
      return {
        ...list,
        ...windowResult(asArray(asObject(validMembers).member), limit),
      };
    },
  },
};
