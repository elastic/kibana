/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import type { Connection } from './client';
import { buildFilterGroup, openctiRequest, OpenctiGraphqlError, toPage } from './client';
import {
  LABELS,
  MARKING_DEFINITIONS,
  OBJECT_DELETE,
  OBJECT_LABEL,
  RELATION_ADD,
  RELATION_DELETE,
} from './queries';
import type {
  DeleteObjectInput,
  LabelChangeInput,
  ListLabelsInput,
  ListMarkingDefinitionsInput,
} from './types';
import {
  DeleteObjectInputSchema,
  LabelChangeInputSchema,
  ListLabelsInputSchema,
  ListMarkingDefinitionsInputSchema,
} from './types';

interface LabelRef {
  id: string;
  value: string;
}

/** OpenCTI's answer to a delete of an object that does not exist or was already deleted. */
const isNotFound = (error: unknown): boolean =>
  error instanceof OpenctiGraphqlError &&
  error.code === 'FUNCTIONAL_ERROR' &&
  /cannot be found/i.test(error.vendorMessage);

export const graphActions: ConnectorSpec['actions'] = {
  listLabels: {
    isTool: true,
    scope: 'read',
    description:
      'List the labels defined in OpenCTI, optionally filtered by text, to find the id of a label before attaching it with addLabel or passing it in labelIds. ' +
      'Returns one page: labels (id, value, color) sorted by value, nextCursor for the next page (null on the last page) and total.',
    input: ListLabelsInputSchema,
    handler: async (ctx, input: ListLabelsInput) => {
      const data = await openctiRequest<{ labels: Connection<Record<string, unknown>> }>(
        ctx,
        'listLabels',
        LABELS,
        { first: input.first, after: input.after, search: input.search }
      );
      const { items, nextCursor, total } = toPage(data.labels);
      return { labels: items, nextCursor, total };
    },
  },

  listMarkingDefinitions: {
    isTool: true,
    scope: 'read',
    description:
      'List the marking definitions (such as TLP:GREEN or PAP:AMBER) the connector account may use, to find the ids to pass in markingIds when creating an indicator or observable. ' +
      'Returns one page: markingDefinitions (id, definition, definition_type, x_opencti_order) sorted by name, nextCursor for the next page (null on the last page) and total.',
    input: ListMarkingDefinitionsInputSchema,
    handler: async (ctx, input: ListMarkingDefinitionsInput) => {
      const data = await openctiRequest<{
        markingDefinitions: Connection<Record<string, unknown>>;
      }>(ctx, 'listMarkingDefinitions', MARKING_DEFINITIONS, {
        first: input.first,
        after: input.after,
        search: input.search,
        filters: buildFilterGroup([['definition_type', input.definitionType]]),
      });
      const { items, nextCursor, total } = toPage(data.markingDefinitions);
      return { markingDefinitions: items, nextCursor, total };
    },
  },

  addLabel: {
    isTool: true,
    scope: 'write',
    description:
      'Attach an existing label to an indicator, observable or other OpenCTI object, for triage and routing. Take the label id from listLabels; a label that does not exist yet cannot be created here. ' +
      'Attaching a label that is already there succeeds and changes nothing. ' +
      'Returns the object id and all its labels (id, value) after the change.',
    input: LabelChangeInputSchema,
    handler: async (ctx, input: LabelChangeInput) => {
      const data = await openctiRequest<{
        stixCoreObjectEdit: { relationAdd: { from: { id: string; objectLabel: LabelRef[] } } };
      }>(ctx, 'addLabel', RELATION_ADD, {
        id: input.entityId,
        input: { toId: input.labelId, relationship_type: OBJECT_LABEL },
      });
      const { id, objectLabel } = data.stixCoreObjectEdit.relationAdd.from;
      return { id, labels: objectLabel };
    },
  },

  removeLabel: {
    isTool: false,
    scope: 'destroy',
    description:
      'Detach a label from an OpenCTI object; the undo of addLabel. Removing a label that is not attached succeeds and changes nothing. ' +
      'Returns the object id and its remaining labels (id, value).',
    input: LabelChangeInputSchema,
    handler: async (ctx, input: LabelChangeInput) => {
      const data = await openctiRequest<{
        stixCoreObjectEdit: { relationDelete: { id: string; objectLabel: LabelRef[] } };
      }>(ctx, 'removeLabel', RELATION_DELETE, {
        id: input.entityId,
        toId: input.labelId,
        relationshipType: OBJECT_LABEL,
      });
      const { id, objectLabel } = data.stixCoreObjectEdit.relationDelete;
      return { id, labels: objectLabel };
    },
  },

  deleteObject: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an indicator, observable or other OpenCTI object by id; the undo of createIndicator and createObservable. When the trash is enabled on the platform, OpenCTI moves the object there, and an administrator can restore it. ' +
      'Because creates update an object that already existed, check that the object was created by the same run before deleting it. ' +
      'Returns { id, deleted: true, notFound: false } after a delete, and { id, deleted: false, notFound: true } when OpenCTI finds no object to delete under that id: one already deleted, one that never existed, or an id that is not a deletable object. A repeated step therefore succeeds.',
    input: DeleteObjectInputSchema,
    handler: async (ctx, input: DeleteObjectInput) => {
      try {
        await openctiRequest<{ stixCoreObjectEdit: { delete: string } }>(
          ctx,
          'deleteObject',
          OBJECT_DELETE,
          { id: input.id }
        );
      } catch (error) {
        if (isNotFound(error)) {
          return { id: input.id, deleted: false, notFound: true };
        }
        throw error;
      }
      return { id: input.id, deleted: true, notFound: false };
    },
  },
};
