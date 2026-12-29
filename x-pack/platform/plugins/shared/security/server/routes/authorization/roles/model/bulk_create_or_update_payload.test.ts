/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBulkCreateOrUpdatePayloadSchema } from './bulk_create_or_update_payload';

describe('getBulkCreateOrUpdatePayloadSchema', () => {
  const mockGetBasePrivilegeNames = jest.fn(() => ({
    global: ['all', 'read'],
    space: ['all', 'read'],
  }));

  const bulkCreateOrUpdatePayloadSchema =
    getBulkCreateOrUpdatePayloadSchema(mockGetBasePrivilegeNames);

  it('should validate a correct payload', () => {
    const payload = {
      roles: {
        role1: {
          kibana: [
            {
              feature: {
                feature1: ['all'],
              },
              spaces: ['*'],
            },
          ],
        },
      },
    };

    expect(() => bulkCreateOrUpdatePayloadSchema.parse(payload)).not.toThrow();
  });

  it('parses the body, roles record, and role definition supplied as JSON strings', () => {
    const role = JSON.stringify({ kibana: JSON.stringify([{ base: '["read"]' }]) });
    expect(
      bulkCreateOrUpdatePayloadSchema.parse(
        JSON.stringify({ roles: JSON.stringify({ reader: role }) })
      )
    ).toEqual({
      roles: { reader: { elasticsearch: {}, kibana: [{ spaces: ['*'], base: ['read'] }] } },
    });
  });

  it('should throw an error for missing roles', () => {
    const payload = {};

    expect(() => bulkCreateOrUpdatePayloadSchema.parse(payload))
      .toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"expected\\": \\"record\\",
          \\"code\\": \\"invalid_type\\",
          \\"path\\": [
            \\"roles\\"
          ],
          \\"message\\": \\"Invalid input: expected record, received undefined\\"
        }
      ]"
    `);
  });

  it('should throw an error for invalid role structure', () => {
    const payload = {
      roles: {
        role1: 'invalid_structure',
      },
    };

    expect(() => bulkCreateOrUpdatePayloadSchema.parse(payload))
      .toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"expected\\": \\"object\\",
          \\"code\\": \\"invalid_type\\",
          \\"path\\": [
            \\"roles\\",
            \\"role1\\"
          ],
          \\"message\\": \\"Invalid input: expected object, received string\\"
        }
      ]"
    `);
  });

  it('should throw an error when too many roles are provided', () => {
    const roles = Object.fromEntries(
      Array.from({ length: 1001 }, (_, i) => [`role${i}`, { kibana: [] }])
    );

    expect(() => bulkCreateOrUpdatePayloadSchema.parse({ roles })).toThrow(
      'cannot contain more than 1000 roles'
    );
  });

  it('should throw an error when no roles are provided', () => {
    expect(() => bulkCreateOrUpdatePayloadSchema.parse({ roles: {} })).toThrow('cannot be empty');
  });

  it('should accept the maximum number of roles', () => {
    const roles = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [`role${i}`, { kibana: [] }])
    );

    expect(() => bulkCreateOrUpdatePayloadSchema.parse({ roles })).not.toThrow();
  });

  it('should throw an error when a role name is too long', () => {
    expect(() =>
      bulkCreateOrUpdatePayloadSchema.parse({ roles: { ['a'.repeat(1025)]: { kibana: [] } } })
    ).toThrow();
  });

  it('should throw an error for an empty role name', () => {
    expect(() =>
      bulkCreateOrUpdatePayloadSchema.parse({ roles: { '': { kibana: [] } } })
    ).toThrow();
  });
});
