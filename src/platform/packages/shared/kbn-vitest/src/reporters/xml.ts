/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import stripAnsi from 'strip-ansi';

const INVALID_XML_CHARS_RE = /[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** Strips ANSI escapes and characters disallowed by XML 1.0 from CDATA payloads. */
export const escapeCdata = (input: string): string =>
  stripAnsi(input).replace(INVALID_XML_CHARS_RE, '');

type AttributeValue = string | number | boolean | null | undefined;

const escapeAttribute = (value: string): string =>
  value
    .replace(INVALID_XML_CHARS_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');

/** Minimal XML element builder for Vitest JUnit XML reports. */
export class XmlElement {
  private readonly attributes: string[] = [];
  private readonly children: Array<XmlElement | { cdata: string }> = [];

  constructor(
    private readonly name: string,
    attrs: Record<string, AttributeValue> = {}
  ) {
    this.att(attrs);
  }

  public att(attrs: Record<string, AttributeValue>): this {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) {
        continue;
      }
      this.attributes.push(` ${key}="${escapeAttribute(String(value))}"`);
    }
    return this;
  }

  public ele(name: string, attrs?: Record<string, AttributeValue>): XmlElement {
    const child = new XmlElement(name, attrs);
    this.children.push(child);
    return child;
  }

  public dat(text: string): this {
    this.children.push({ cdata: text.replace(/]]>/g, ']]]]><![CDATA[>') });
    return this;
  }

  public toString(): string {
    const open = `<${this.name}${this.attributes.join('')}`;
    if (!this.children.length) {
      return `${open}/>`;
    }
    const inner = this.children
      .map((child) =>
        child instanceof XmlElement ? child.toString() : `<![CDATA[${child.cdata}]]>`
      )
      .join('');
    return `${open}>${inner}</${this.name}>`;
  }

  public end(): string {
    return `<?xml version="1.0" encoding="utf-8"?>${this.toString()}`;
  }
}
