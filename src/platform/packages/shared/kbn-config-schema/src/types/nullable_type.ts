/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { internals } from '../internals';
import { LiteralType } from './literal_type';
import type { ExtendsDeepOptions } from './type';
import { Type } from './type';
import { handleUnionError } from './union_type';

export class NullableType<V> extends Type<V | null> {
  private readonly nullableType: Type<V>;

  constructor(type: Type<V>) {
    const nullType = new LiteralType(null);
    super(
      () => {
        const schema = internals
          .alternatives([type.getSchema(), nullType.getSchema()])
          .match('any');
        // Accepts `null` before trying the alternatives, so it skips the failing validation of `type`.
        schema.$_setFlag('_acceptNull', true, { clone: false });
        return schema;
      },
      { defaultValue: null }
    );
    this.nullableType = type;
  }

  public extendsDeep(options: ExtendsDeepOptions) {
    return new NullableType(this.nullableType.extendsDeep(options));
  }

  protected handleError(type: string, context: Record<string, any>, path: string[]) {
    return handleUnionError(type, context, path);
  }
}
