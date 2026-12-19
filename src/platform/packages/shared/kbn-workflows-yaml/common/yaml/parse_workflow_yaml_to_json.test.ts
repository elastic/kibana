/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorContractUnion } from '@kbn/workflows';
import { generateYamlSchemaFromConnectors, getElasticsearchConnectors } from '@kbn/workflows';
import type { ZodSafeParseResult } from '@kbn/zod/v4';
import { z } from '@kbn/zod/v4';
import { parseWorkflowYamlToJSON } from './parse_workflow_yaml_to_json';

describe('parseWorkflowYamlToJSON', () => {
  const mockConnectors: ConnectorContractUnion[] = [
    {
      type: 'noop',
      paramsSchema: z.object({
        message: z.string(),
      }),
      outputSchema: z.object({
        message: z.string(),
      }),
      summary: null,
      description: null,
    },
  ];
  const yamlSchemaLoose = generateYamlSchemaFromConnectors(mockConnectors, [], true);

  it('should parse yaml to json according to partial zod schema', () => {
    const yaml = `steps:
      - name: step1
        type: noop
        with:
          message: "Hello, world!"
    `;
    const result = parseWorkflowYamlToJSON(yaml, yamlSchemaLoose);
    expect(result.success).toBe(true);
    expect((result as ZodSafeParseResult<typeof yamlSchemaLoose>).data).toEqual({
      version: '1',
      enabled: true,
      triggers: [],
      steps: [{ name: 'step1', type: 'noop', with: { message: 'Hello, world!' } }],
    });
  });

  it('should fail if yaml does not match zod schema', () => {
    const yaml = `steps:
      - name: step1
        type-id: noop
        with:
          message: "Hello, world!"
    `;
    const result = parseWorkflowYamlToJSON(yaml, yamlSchemaLoose);
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });

  it('should fail if yaml is invalid', () => {
    const yaml = 'invalid yaml';
    const result = parseWorkflowYamlToJSON(yaml, z.object({ a: z.string() }));
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });

  it('should keep template expressions as is if they are in a string', () => {
    const yaml = `steps:
      - name: step1
        type: noop
        with:
          message: Hello, {{event.message}}
    `;
    const result = parseWorkflowYamlToJSON(yaml, yamlSchemaLoose);
    expect(result.success).toBe(true);
    expect((result as ZodSafeParseResult<typeof yamlSchemaLoose>).data).toEqual({
      version: '1',
      enabled: true,
      triggers: [],
      steps: [{ name: 'step1', type: 'noop', with: { message: 'Hello, {{event.message}}' } }],
    });
  });

  it('should fail on unquoted template expressions', () => {
    const yaml = `steps:
      - name: step1
        action:
          type: noop
          params:
            message: {{event.message}}
    `;
    const result = parseWorkflowYamlToJSON(
      yaml,
      z.object({
        steps: z.array(
          z.object({
            name: z.string(),
            action: z.object({
              type: z.string(),
              params: z.object({
                message: z.string(),
              }),
            }),
          })
        ),
      })
    );
    expect(result.success).toBe(false);
    expect(result.error?.message).toContain('Invalid key type: map in range');
  });

  describe('dynamic value filtering (${{ }} syntax)', () => {
    it('should suppress validation errors for dynamic values', () => {
      const schema = z.object({
        steps: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            with: z.object({
              count: z.number(),
              cases: z.array(
                z.object({
                  severity: z.enum(['low', 'medium', 'high', 'critical']),
                })
              ),
            }),
          })
        ),
      });

      const yaml = `steps:
        - name: step1
          type: noop
          with:
            count: $\{\{ inputs.count \}\}
            cases:
              - severity: $\{\{ inputs.severity \}\}
      `;
      const result = parseWorkflowYamlToJSON(yaml, schema);
      expect(result.success).toBe(true);
    });

    it.each(['"{{ inputs.x }}"', '"${{ inputs.x }}"', '"{% if x %}y{% endif %}"'])(
      'should reject a document that is only the template value %s',
      (yaml) => {
        const result = parseWorkflowYamlToJSON(yaml, z.object({ name: z.string() }));
        expect(result.success).toBe(false);
      }
    );

    describe('inside a union', () => {
      // Same shape as the generated ES shortcut types: `anyOf: [full object, shortcut]`.
      const schema = z.object({
        prefix: z.union([
          z.object({ value: z.string(), case_insensitive: z.optional(z.boolean()) }),
          z.string(),
        ]),
      });

      it('should suppress the union error when one branch fails only at template values', () => {
        const yaml = `prefix:
          value: web
          case_insensitive: "{{ inputs.ci }}"
        `;
        const result = parseWorkflowYamlToJSON(yaml, schema);
        expect(result).toMatchObject({
          success: true,
          data: { prefix: { value: 'web', case_insensitive: '{{ inputs.ci }}' } },
        });
      });

      describe('with the generated Elasticsearch schema', () => {
        const esSchema = generateYamlSchemaFromConnectors(getElasticsearchConnectors(), []);
        const toWorkflowYaml = (withLines: string[]) =>
          [
            'name: templated-union-fields',
            'enabled: true',
            'triggers:',
            '  - type: manual',
            'steps:',
            '  - name: search',
            '    type: elasticsearch.search',
            '    with:',
            '      index: logs',
            ...withLines.map((line) => `      ${line}`),
          ].join('\n');

        // Each case has one templated field, so it cannot hide behind another template.
        it.each([
          [
            'prefix full form',
            [
              'query:',
              '  prefix:',
              '    host.name:',
              '      value: web',
              '      case_insensitive: VALUE',
            ],
          ],
          [
            'match_phrase full form',
            [
              'query:',
              '  match_phrase:',
              '    message:',
              '      query: refused',
              '      slop: VALUE',
            ],
          ],
          [
            // `_source` is a union whose source filter branch is a union at the same value.
            '_source filter inside two nested unions',
            ['_source:', '  includes: ["host.*"]', '  exclude_vectors: VALUE'],
          ],
        ])('%s: accepts a template and rejects a wrong literal', (_name, withLines) => {
          const templated = parseWorkflowYamlToJSON(
            toWorkflowYaml(withLines.map((line) => line.replace('VALUE', '"{{ inputs.value }}"'))),
            esSchema
          );
          expect(templated.success ? undefined : templated.error.message).toBeUndefined();
          expect(JSON.stringify(templated.success && templated.data)).toContain(
            '{{ inputs.value }}'
          );

          const wrongLiteral = parseWorkflowYamlToJSON(
            toWorkflowYaml(withLines.map((line) => line.replace('VALUE', '"not-a-valid-value"'))),
            esSchema
          );
          expect(wrongLiteral.success).toBe(false);
        });
      });

      it('should keep the union error when a branch also fails at a non-template value', () => {
        const yaml = `prefix:
          value: 42
          case_insensitive: "{{ inputs.ci }}"
        `;
        const result = parseWorkflowYamlToJSON(yaml, schema);
        expect(result.success).toBe(false);
      });
    });

    it('should still show validation errors for non-dynamic invalid values', () => {
      const schema = z.object({
        steps: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            with: z.object({
              count: z.number(),
            }),
          })
        ),
      });

      const yaml = `steps:
        - name: step1
          type: noop
          with:
            count: invalid
      `;
      const result = parseWorkflowYamlToJSON(yaml, schema);
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should filter dynamic value errors but keep other errors', () => {
      const schema = z.object({
        steps: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            with: z.object({
              message: z.string(),
              count: z.number(),
            }),
          })
        ),
      });

      const yaml = `steps:
        - name: step1
          type: noop
          with:
            message: $\{\{ inputs.message \}\}
            count: invalid
      `;
      const result = parseWorkflowYamlToJSON(yaml, schema);
      expect(result.success).toBe(false);
      expect(result.error?.message).toContain('number');
    });

    it('should also suppress errors for regular {{ }} template syntax', () => {
      const schema = z.object({
        steps: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            with: z.object({
              count: z.number(),
              cases: z.array(
                z.object({
                  severity: z.enum(['low', 'medium', 'high', 'critical']),
                })
              ),
            }),
          })
        ),
      });

      const yaml = `steps:
        - name: step1
          type: noop
          with:
            count: "{{ inputs.count }}"
            cases:
              - severity: "{{ inputs.severity }}"
      `;
      const result = parseWorkflowYamlToJSON(yaml, schema);
      expect(result.success).toBe(true);
    });

    it('should also suppress errors for Liquid tag syntax {% ... %}', () => {
      const schema = z.object({
        steps: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            with: z.object({
              severity: z.enum(['low', 'medium', 'high', 'critical']),
            }),
          })
        ),
      });

      const yaml = `steps:
        - name: step1
          type: noop
          with:
            severity: |
              {%- if steps.get_source_version.output.severity == "critical" -%}
              critical
              {%- elsif steps.get_source_version.output.severity == "high" -%}
              high
              {%- else -%}
              low
              {%- endif -%}
      `;
      const result = parseWorkflowYamlToJSON(yaml, schema);
      expect(result.success).toBe(true);
    });

    it('should not suppress errors if the variable is inside a string and field should be a number', () => {
      const schema = z.object({
        steps: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            with: z.object({
              count: z.number(),
            }),
          })
        ),
      });
      const yaml = `steps:
        - name: step1
          type: noop
          with:
            count: "some string with a variable {{ inputs.count }}"
      `;
      const result = parseWorkflowYamlToJSON(yaml, schema);
      expect(result.success).toBe(false);
    });
  });

  describe('templates inside a union', () => {
    const closedByIds = z.object({
      status: z.literal('closed'),
      reason: z.enum(['false_positive', 'duplicate']),
      signal_ids: z.array(z.string()),
    });
    const closedByQuery = z.object({
      status: z.literal('closed'),
      reason: z.enum(['false_positive', 'duplicate']),
      query: z.record(z.string(), z.unknown()),
    });
    const reopen = z.object({
      status: z.literal('open'),
      query: z.record(z.string(), z.unknown()),
    });
    const schema = z.object({
      steps: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          // A union nested in a union, like the generated SetAlertsStatus body.
          with: z.union([z.union([closedByIds, closedByQuery]), reopen]),
        })
      ),
    });

    it('accepts a template in a position that one union branch otherwise satisfies', () => {
      const yaml = `steps:
        - name: close
          type: noop
          with:
            status: closed
            reason: "{{ inputs.reason }}"
            query:
              match_all: {}
      `;
      expect(parseWorkflowYamlToJSON(yaml, schema).success).toBe(true);
    });

    it('accepts a dynamic value and a Liquid tag in the same position', () => {
      const dynamic = `steps:
        - name: close
          type: noop
          with:
            status: closed
            reason: $\{\{ inputs.reason \}\}
            query: {}
      `;
      const liquid = `steps:
        - name: close
          type: noop
          with:
            status: closed
            reason: "{% if inputs.dup %}duplicate{% else %}false_positive{% endif %}"
            query: {}
      `;
      expect(parseWorkflowYamlToJSON(dynamic, schema).success).toBe(true);
      expect(parseWorkflowYamlToJSON(liquid, schema).success).toBe(true);
    });

    it('still rejects a concrete value that no branch accepts', () => {
      const yaml = `steps:
        - name: close
          type: noop
          with:
            status: closed
            reason: not_a_reason
            query: {}
      `;
      expect(parseWorkflowYamlToJSON(yaml, schema).success).toBe(false);
    });

    it('still rejects a union when the branch that fits the template is missing a field', () => {
      // `reason` is a template, but each branch also lacks its own required field.
      const yaml = `steps:
        - name: close
          type: noop
          with:
            status: closed
            reason: "{{ inputs.reason }}"
      `;
      expect(parseWorkflowYamlToJSON(yaml, schema).success).toBe(false);
    });

    it('still rejects a template-free value that matches no branch', () => {
      const yaml = `steps:
        - name: close
          type: noop
          with:
            status: archived
      `;
      expect(parseWorkflowYamlToJSON(yaml, schema).success).toBe(false);
    });
  });
});
