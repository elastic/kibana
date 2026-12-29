/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Context, Emitter, Liquid } from 'liquidjs';

/**
 * Makes the named tags escape what they write, the way `{{ }}` does: liquidjs applies `outputEscape`
 * only to `{{ }}`, so `echo` and `cycle` would write markup. Each tag is replaced by a subclass that
 * parses and runs as the original, and escapes what it writes or returns.
 */
export const registerEscapedTags = (
  liquid: Pick<Liquid, 'options' | 'tags'>,
  names: readonly string[]
): void => {
  const { outputEscape } = liquid.options;
  // Without it the wrapper would have nothing to escape with, and the tags would stay raw.
  if (!outputEscape)
    throw new Error('The engine needs `outputEscape` to escape what a tag writes.');
  // Narrowed once here: a class below cannot see the narrowing of a variable of this function.
  const escape: NonNullable<typeof outputEscape> = outputEscape;

  names.forEach((name) => {
    const OriginalTag = liquid.tags[name];
    // A tag this version of the engine does not have cannot be written by a template either.
    if (!OriginalTag) return;

    // Read off the prototype: the engine types `render` as abstract, which `super` cannot call.
    const originalRender = OriginalTag.prototype.render;

    class EscapedTag extends OriginalTag {
      *render(ctx: Context, emitter: Emitter): Generator<unknown, unknown, unknown> {
        // A filter of the engine runs with the context as `this`, which the escape reads.
        const escapeAsOutput = (value: unknown): string => escape.call({ context: ctx }, value);
        const escaping: Emitter = Object.create(emitter);
        escaping.write = (html: unknown) => emitter.write(escapeAsOutput(html));
        const returned = yield originalRender.call(this, ctx, escaping);
        // What a tag returns is written by the renderer, so it is escaped too. Nothing, or a falsy
        // value that the renderer would skip, is left as it is.
        return returned ? escapeAsOutput(returned) : returned;
      }
    }

    // Not `registerTag`: the safe engine has none, and replacing the entry of an allowed tag is enough.
    liquid.tags[name] = EscapedTag;
  });
};
