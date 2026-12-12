/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConnectorAuditAction, connectorAuditEvent } from './audit_events';

describe('#connectorAuditEvent', () => {
  test('creates event with `unknown` outcome', () => {
    expect(
      connectorAuditEvent({
        action: ConnectorAuditAction.CREATE,
        outcome: 'unknown',
        savedObject: { type: 'action', id: 'ACTION_ID' },
      })
    ).toMatchInlineSnapshot(`
      Object {
        "error": undefined,
        "event": Object {
          "action": "connector_create",
          "category": Array [
            "database",
          ],
          "outcome": "unknown",
          "type": Array [
            "creation",
          ],
        },
        "kibana": Object {
          "saved_object": Object {
            "id": "ACTION_ID",
            "type": "action",
          },
        },
        "message": "User is creating connector [id=ACTION_ID]",
      }
    `);
  });

  test('creates event with `success` outcome', () => {
    expect(
      connectorAuditEvent({
        action: ConnectorAuditAction.CREATE,
        savedObject: { type: 'action', id: 'ACTION_ID' },
      })
    ).toMatchInlineSnapshot(`
      Object {
        "error": undefined,
        "event": Object {
          "action": "connector_create",
          "category": Array [
            "database",
          ],
          "outcome": "success",
          "type": Array [
            "creation",
          ],
        },
        "kibana": Object {
          "saved_object": Object {
            "id": "ACTION_ID",
            "type": "action",
          },
        },
        "message": "User has created connector [id=ACTION_ID]",
      }
    `);
  });

  test('creates event with `failure` outcome', () => {
    expect(
      connectorAuditEvent({
        action: ConnectorAuditAction.CREATE,
        savedObject: { type: 'action', id: 'ACTION_ID' },
        error: new Error('ERROR_MESSAGE'),
      })
    ).toMatchInlineSnapshot(`
      Object {
        "error": Object {
          "code": "Error",
          "message": "ERROR_MESSAGE",
        },
        "event": Object {
          "action": "connector_create",
          "category": Array [
            "database",
          ],
          "outcome": "failure",
          "type": Array [
            "creation",
          ],
        },
        "kibana": Object {
          "saved_object": Object {
            "id": "ACTION_ID",
            "type": "action",
          },
        },
        "message": "Failed attempt to create connector [id=ACTION_ID]",
      }
    `);
  });

  describe('connector_execute', () => {
    test('includes kibana.action.spec_version when a versioned spec ran', () => {
      expect(
        connectorAuditEvent({
          action: ConnectorAuditAction.EXECUTE,
          savedObject: { type: 'action', id: 'ACTION_ID' },
          specVersion: '1.2',
        })
      ).toEqual({
        message: 'User has executed connector [id=ACTION_ID]',
        event: {
          action: 'connector_execute',
          category: ['database'],
          type: undefined,
          outcome: 'success',
        },
        kibana: {
          saved_object: { type: 'action', id: 'ACTION_ID' },
          action: { spec_version: '1.2' },
        },
        error: undefined,
      });
    });

    test('omits kibana.action when no spec version ran', () => {
      const event = connectorAuditEvent({
        action: ConnectorAuditAction.EXECUTE,
        savedObject: { type: 'action', id: 'ACTION_ID' },
      });

      expect(event.event?.outcome).toBe('success');
      expect(event.kibana).toEqual({ saved_object: { type: 'action', id: 'ACTION_ID' } });
      expect(event.kibana).not.toHaveProperty('action');
    });

    test('creates a failure event with spec_version', () => {
      const event = connectorAuditEvent({
        action: ConnectorAuditAction.EXECUTE,
        savedObject: { type: 'action', id: 'ACTION_ID' },
        specVersion: '1.0',
        error: new Error('boom'),
      });

      expect(event.message).toBe('Failed attempt to execute connector [id=ACTION_ID]');
      expect(event.event?.outcome).toBe('failure');
      expect(event.error).toEqual({ code: 'Error', message: 'boom' });
      expect(event.kibana?.action).toEqual({ spec_version: '1.0' });
    });

    test('creates a failure event without kibana.action when no version resolved', () => {
      const event = connectorAuditEvent({
        action: ConnectorAuditAction.EXECUTE,
        savedObject: { type: 'action', id: 'ACTION_ID' },
        error: new Error('boom'),
      });

      expect(event.event?.outcome).toBe('failure');
      expect(event.kibana).not.toHaveProperty('action');
    });
  });
});
