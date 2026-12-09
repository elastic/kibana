/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { monaco, shellLanguage } from "../../../monaco_imports";
import { getShellSuggestionProvider } from "./completion";

const { keywords, builtins } = shellLanguage;

const suggestionsFor = (word: { startColumn: number; endColumn: number }) => {
  const model = {
    getWordUntilPosition: () => ({ word: "", ...word }),
  } as unknown as monaco.editor.ITextModel;
  const position = { lineNumber: 3, column: word.endColumn } as monaco.Position;
  const result = getShellSuggestionProvider().provideCompletionItems(
    model,
    position,
    {} as monaco.languages.CompletionContext,
    {} as monaco.CancellationToken,
  );
  if (!result || result instanceof Promise) {
    throw new Error("shell suggestions are returned synchronously");
  }
  return result.suggestions;
};

describe("getShellSuggestionProvider", () => {
  it("suggests every shell keyword and builtin from the grammar", () => {
    const suggestions = suggestionsFor({ startColumn: 1, endColumn: 1 });

    expect(suggestions).toHaveLength(keywords.length + builtins.length);
    expect(
      suggestions
        .filter((item) => item.kind === monaco.languages.CompletionItemKind.Keyword)
        .map((item) => item.label),
    ).toEqual(keywords);
    expect(
      suggestions
        .filter((item) => item.kind === monaco.languages.CompletionItemKind.Function)
        .map((item) => item.label),
    ).toEqual(builtins);
    expect(suggestions.every((item) => item.insertText === item.label)).toBe(true);
  });

  it("replaces the word under the cursor", () => {
    const suggestions = suggestionsFor({ startColumn: 2, endColumn: 6 });

    expect(suggestions[0]?.range).toEqual({
      startLineNumber: 3,
      endLineNumber: 3,
      startColumn: 2,
      endColumn: 6,
    });
  });
});
