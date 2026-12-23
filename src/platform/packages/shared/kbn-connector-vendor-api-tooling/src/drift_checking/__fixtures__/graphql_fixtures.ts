/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const before = `
  type Query { items(ids: [ID!], limit: Int = 10, state: State): [Item!]!, old: Int @deprecated }
  type Mutation { archive(opts: Opts!): Item }
  input Opts { reason: String, force: Boolean }
  enum State { OPEN CLOSED }
  enum Color { RED GREEN }
  type Item { id: ID!, name: String!, size: Int, color: Color, owner: User }
  type User { id: ID!, email: String }
`;

export const after = `
  type Query { items(ids: [ID!], limit: Int = 20, state: State, q: String): [Item!]! }
  type Mutation { archive(opts: Opts!, dry: Boolean): Item }
  input Opts { reason: Int, force: Boolean @deprecated(reason: "always forced"), mode: String! }
  enum State { OPEN CLOSED ARCHIVED }
  enum Color { RED GREEN BLUE }
  type Item { id: ID!, name: String @deprecated(reason: "use title"), title: String, color: Color, owner: User }
  type User { id: ID!, email: String }
`;

export const roots = [
  { method: 'query', path: 'items' },
  { method: 'query', path: 'old' },
  { method: 'mutation', path: 'archive' },
];
