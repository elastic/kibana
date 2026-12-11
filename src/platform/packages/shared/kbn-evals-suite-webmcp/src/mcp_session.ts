/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * One chrome-devtools-mcp server per worker, spoken to with the MCP SDK. This
 * is the same transport a developer's agent uses; the suite only adds an
 * allowlist per arm.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Arm } from './protocol';

const BROWSER_TOOLS = [
  'list_pages',
  'select_page',
  'navigate_page',
  'new_page',
  'close_page',
  'take_snapshot',
  'click',
  'fill',
  'fill_form',
  'type_text',
  'press_key',
  'wait_for',
  'evaluate_script',
  'list_console_messages',
];
const WEBMCP_TOOLS = ['list_3p_developer_tools', 'execute_3p_developer_tool'];

export const toolAllowlist = (arm: Arm) =>
  arm === 'A' ? BROWSER_TOOLS : [...BROWSER_TOOLS, ...WEBMCP_TOOLS];

/** MCP text content, joined and bounded so page snapshots cannot flood the context. */
export const resultText = (content: Array<{ type: string; text?: string }>, max = 12_000) => {
  const text = content
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('\n');
  return text.length > max
    ? `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]`
    : text;
};

export class McpSession {
  private readonly client = new Client({ name: 'kbn-evals-suite-webmcp', version: '0.0.1' });
  private transport?: StdioClientTransport;
  private tools: Tool[] = [];

  static entry(): string {
    const entry = process.env.WEBMCP_MCP_ENTRY;
    if (!entry) {
      throw new Error(
        'Set WEBMCP_MCP_ENTRY to the pinned chrome-devtools-mcp executable (see the suite README)'
      );
    }
    return entry;
  }

  async start() {
    this.transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        McpSession.entry(),
        '--isolated',
        '--categoryExperimentalWebmcp',
        '--categoryExperimentalThirdParty',
        '--chromeArg=--enable-features=WebMCP',
        '--no-usage-statistics',
        '--no-performance-crux',
        ...(process.env.WEBMCP_CHROME ? [`--executablePath=${process.env.WEBMCP_CHROME}`] : []),
        ...(process.env.WEBMCP_HEADLESS === '1' ? ['--headless'] : []),
      ],
      stderr: 'ignore',
    });
    await this.client.connect(this.transport);
    this.tools = (await this.client.listTools()).tools;
    const missing = WEBMCP_TOOLS.filter((name) => !this.tools.some((t) => t.name === name));
    if (missing.length) {
      throw new Error(
        `chrome-devtools-mcp is missing ${missing.join(', ')}; WebMCP categories are not enabled`
      );
    }
    return this;
  }

  listTools(arm: Arm): Tool[] {
    const allow = new Set(toolAllowlist(arm));
    return this.tools.filter((tool) => allow.has(tool.name));
  }

  async call(name: string, args: Record<string, unknown> = {}, timeoutMs = 60_000) {
    const result = CallToolResultSchema.parse(
      await this.client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs })
    );
    return { text: resultText(result.content as never), isError: Boolean(result.isError) };
  }

  /** Run a function in the selected page and parse its JSON return. */
  async evaluate<T>(pageId: number, fn: string): Promise<T> {
    const { text, isError } = await this.call('evaluate_script', { pageId, function: fn });
    if (isError) throw new Error(`evaluate_script failed: ${text.slice(0, 300)}`);
    const fenced = text.match(/```json\n([\s\S]*?)\n```/);
    return JSON.parse(fenced ? fenced[1] : text) as T;
  }

  async pageIds(): Promise<number[]> {
    const { text } = await this.call('list_pages');
    return [...text.matchAll(/^(\d+): /gm)].map((m) => Number(m[1]));
  }

  async close() {
    await this.client.close().catch(() => undefined);
  }
}
