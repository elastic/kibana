/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Language } from './languages';

export interface InstallCommand {
  syntax: 'bash' | 'xml';
  command: string;
}

/** The command that installs the Elasticsearch client for each language. cURL needs no install. */
export const INSTALL_COMMANDS: Partial<Record<Language, InstallCommand>> = {
  python: { syntax: 'bash', command: 'python -m pip install elasticsearch' },
  javascript: { syntax: 'bash', command: 'npm install @elastic/elasticsearch' },
  java: {
    syntax: 'xml',
    command: `<dependency>
  <groupId>co.elastic.clients</groupId>
  <artifactId>elasticsearch-java</artifactId>
  <version>9.6.0</version>
</dependency>`,
  },
  go: { syntax: 'bash', command: 'go get github.com/elastic/go-elasticsearch/v9@latest' },
  rust: {
    syntax: 'bash',
    command: `cargo add elasticsearch serde_json
cargo add tokio --features full`,
  },
  csharp: { syntax: 'bash', command: 'dotnet add package Elastic.Clients.Elasticsearch' },
  ruby: { syntax: 'bash', command: 'gem install elasticsearch' },
};
