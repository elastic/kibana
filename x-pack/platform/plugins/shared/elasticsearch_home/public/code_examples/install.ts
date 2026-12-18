/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Language } from './languages';

/** The shell command that installs the Elasticsearch client for each language; cURL and Java have none. */
export const INSTALL_COMMANDS: Partial<Record<Language, string>> = {
  python: 'python -m pip install elasticsearch',
  javascript: 'npm install @elastic/elasticsearch',
  go: 'go get github.com/elastic/go-elasticsearch/v9@latest',
  rust: `cargo add elasticsearch serde_json
cargo add tokio --features full`,
  csharp: 'dotnet add package Elastic.Clients.Elasticsearch',
  ruby: 'gem install elasticsearch',
};
