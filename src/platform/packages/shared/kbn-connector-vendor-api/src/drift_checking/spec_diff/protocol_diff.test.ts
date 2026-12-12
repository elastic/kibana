/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { McpTool } from '../../emulator/protocols/mcp/mcp_protocol';
import type { SearchToolDraft } from '../../shared/spec/__fixtures__/protocol_fixtures';
import { mcpSpec, project, tools } from '../../shared/spec/__fixtures__/protocol_fixtures';
import { projectProtocolSpec } from '../../shared/spec/protocol_sources';
import { diffProtocolSnapshots } from './protocol_diff';

const diffOf = (format: 'graphql' | 'mcp', base: string, current: string) =>
  diffProtocolSnapshots(format, base, current).map(({ kind, id }) => [kind, id]);

describe('diffProtocolSnapshots', () => {
  const schema = (board: string, state = 'OPEN') =>
    project(`type Query { board: Board } type Board { ${board} } enum State { ${state} }`, [
      'query board',
    ]);
  const base = schema('id: ID! state: State');

  it.each([
    ['a removed field', schema('state: State'), 'breaking', 'FIELD_REMOVED'],
    [
      'a new enum value',
      schema('id: ID! state: State', 'OPEN CLOSED'),
      'breaking',
      'VALUE_ADDED_TO_ENUM',
    ],
    ['a new field', schema('id: ID! state: State name: String'), 'non-breaking', 'FIELD_ADDED'],
    [
      'a deprecated field',
      schema('id: ID! @deprecated(reason: "gone") state: State'),
      'deprecation',
      'DEPRECATION_ADDED',
    ],
  ])('classifies %s in GraphQL', (_, current, kind, id) => {
    expect(diffOf('graphql', base, current)).toContainEqual([kind, id]);
  });

  it('treats a value added to an enum only requests send as non-breaking', () => {
    const inputOnly = (values: string) =>
      project(
        `type Query { boards(state: State): Board } type Board { id: ID! } enum State { ${values} }`,
        ['query boards']
      );

    expect(diffOf('graphql', inputOnly('OPEN'), inputOnly('OPEN CLOSED'))).toContainEqual([
      'non-breaking',
      'VALUE_ADDED_TO_ENUM',
    ]);
  });

  it('treats optional arguments as non-breaking and required ones as breaking in GraphQL', () => {
    const withArgument = (argument: string) =>
      project(`type Query { board(${argument}): String }`, ['query board']);
    const noArgument = project('type Query { board: String }', ['query board']);

    expect(diffOf('graphql', noArgument, withArgument('a: Int'))).toContainEqual([
      'non-breaking',
      'OPTIONAL_ARG_ADDED',
    ]);
    expect(diffOf('graphql', noArgument, withArgument('a: Int!'))).toContainEqual([
      'breaking',
      'REQUIRED_ARG_ADDED',
    ]);
  });

  const snapshot = (change: (tool: SearchToolDraft) => void = () => {}) => {
    const tool: SearchToolDraft = JSON.parse(JSON.stringify(tools[0]));
    change(tool);
    return projectProtocolSpec({ ...mcpSpec, tools: [tool as unknown as McpTool] }, [
      'tools/call search',
    ]);
  };
  const mcpBase = snapshot();

  it.each([
    [
      'a new required input',
      (tool: SearchToolDraft) => {
        tool.inputSchema.required.push('mode');
      },
      'breaking',
      'mcp-input-required-changed',
    ],
    [
      'a removed input',
      (tool: SearchToolDraft) => {
        delete tool.inputSchema.properties.mode;
      },
      'breaking',
      'mcp-input-property-removed',
    ],
    [
      'a narrowed input enum',
      (tool: SearchToolDraft) => {
        tool.inputSchema.properties.mode.enum = ['fast'];
      },
      'breaking',
      'mcp-input-enum-changed',
    ],
    [
      'a widened input enum',
      (tool: SearchToolDraft) => {
        tool.inputSchema.properties.mode.enum = ['fast', 'full', 'deep'];
      },
      'non-breaking',
      'mcp-input-enum-changed',
    ],
    [
      'a widened output enum',
      (tool: SearchToolDraft) => {
        tool.outputSchema.properties.kind.enum = ['file', 'folder'];
      },
      'breaking',
      'mcp-output-enum-changed',
    ],
    [
      'an output that may now be missing',
      (tool: SearchToolDraft) => {
        tool.outputSchema.required = [];
      },
      'breaking',
      'mcp-output-required-changed',
    ],
    [
      'a new optional input',
      (tool: SearchToolDraft) => {
        tool.inputSchema.properties.limit = { type: 'integer' };
      },
      'non-breaking',
      'mcp-input-property-added',
    ],
    [
      'a tighter bound',
      (tool: SearchToolDraft) => {
        tool.inputSchema.properties.query.maxLength = 10;
      },
      'breaking',
      'mcp-input-schema-changed',
    ],
    [
      'a new enum on an input that had none',
      (tool: SearchToolDraft) => {
        tool.inputSchema.properties.query.enum = ['only'];
      },
      'breaking',
      'mcp-input-enum-changed',
    ],
    [
      'an enum dropped from an input',
      (tool: SearchToolDraft) => {
        delete tool.inputSchema.properties.mode.enum;
      },
      'non-breaking',
      'mcp-input-enum-changed',
    ],
    [
      'an enum dropped from an output',
      (tool: SearchToolDraft) => {
        delete tool.outputSchema.properties.kind.enum;
      },
      'breaking',
      'mcp-output-enum-changed',
    ],
    [
      'a new enum on an output that had none',
      (tool: SearchToolDraft) => {
        tool.outputSchema.properties.total.enum = [1];
      },
      'non-breaking',
      'mcp-output-enum-changed',
    ],
    [
      'a type dropped from an output',
      (tool: SearchToolDraft) => {
        delete tool.outputSchema.properties.total.type;
      },
      'breaking',
      'mcp-output-type-changed',
    ],
    [
      'a tool that stops being read-only',
      (tool: SearchToolDraft) => {
        tool.annotations.readOnlyHint = false;
      },
      'breaking',
      'mcp-read-only-changed',
    ],
  ])('classifies %s in MCP', (_, change, kind, id) => {
    expect(diffOf('mcp', mcpBase, snapshot(change))).toContainEqual([kind, id]);
  });

  it('treats a tool gaining readOnlyHint, or dropping it explicitly, as non-breaking', () => {
    const readOnly = (hint: boolean | undefined) =>
      JSON.stringify({
        tools: [
          {
            name: 'search',
            inputSchema: { type: 'object' },
            ...(hint === undefined ? {} : { annotations: { readOnlyHint: hint } }),
          },
        ],
      });

    expect(diffOf('mcp', readOnly(undefined), readOnly(true))).toEqual([
      ['non-breaking', 'mcp-read-only-changed'],
    ]);
    expect(diffOf('mcp', readOnly(undefined), readOnly(false))).toEqual([]);
    expect(diffOf('mcp', readOnly(true), readOnly(undefined))).toEqual([
      ['breaking', 'mcp-read-only-changed'],
    ]);
  });

  it('compares enum values by content, so unchanged objects are no change', () => {
    const withEnum = (values: unknown[]) =>
      projectProtocolSpec(
        {
          ...mcpSpec,
          tools: [
            {
              name: 'search',
              inputSchema: { type: 'object', properties: { a: { enum: values } } },
            },
          ],
        },
        ['search']
      );

    expect(diffOf('mcp', withEnum([{ kind: 'a' }]), withEnum([{ kind: 'a' }]))).toEqual([]);
    expect(diffOf('mcp', withEnum([{ kind: 'a' }]), withEnum([{ kind: 'b' }]))).toContainEqual([
      'breaking',
      'mcp-input-enum-changed',
    ]);
  });

  it('reports deprecated GraphQL arguments, fields and enum values', () => {
    const withDeprecated = (argument: string, field: string, value: string) =>
      project(
        `type Query { board(a: Int${argument}): Board } type Board { id: ID${field}, state: State } enum State { OPEN${value} }`,
        ['query board']
      );
    const deprecated = ' @deprecated(reason: "gone")';
    const undeprecated = withDeprecated('', '', '');

    for (const current of [
      withDeprecated(deprecated, '', ''),
      withDeprecated('', deprecated, ''),
      withDeprecated('', '', deprecated),
    ]) {
      expect(diffOf('graphql', undeprecated, current)).toEqual([
        ['deprecation', 'DEPRECATION_ADDED'],
      ]);
    }
  });

  it('reports a removed MCP tool', () => {
    expect(diffOf('mcp', mcpBase, JSON.stringify({ tools: [] }))).toEqual([
      ['breaking', 'mcp-tool-removed'],
    ]);
  });
});
