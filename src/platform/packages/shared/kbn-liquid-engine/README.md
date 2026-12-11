# @kbn/liquid-engine

One locked-down [liquidjs](https://liquidjs.com/) engine factory for every Kibana feature that
renders Liquid templates.

```ts
import { createSafeLiquidEngine } from '@kbn/liquid-engine';

const engine = createSafeLiquidEngine({
  allowedTags: ['assign', 'if', 'for'],
  outputEscape: 'escape',
});
```

`createSafeLiquidEngine` takes the usual `LiquidOptions` except the ones that control template
loading, which it always sets itself:

- No file loading. The engine uses a filesystem that has no files and no template roots
  (`root`, `partials` and `layouts` are empty, `relativeReference` and `dynamicPartials` are off,
  `templates` is unset). liquidjs's browser build would otherwise resolve file tags over the
  network.
- An explicit tag allowlist. Every consumer passes `allowedTags`; any other tag is removed from
  the engine and fails to parse. The file-loading tags (`PARTIAL_TAGS`: `include`, `render`,
  `layout`) cannot be allowed: passing one throws. The returned engine has no `registerTag` or
  `plugin`, and adding a tag at runtime throws. Removing one still works.
- Variables resolve to own properties only (`ownPropertyOnly`).

The options are applied after the caller's, so they also hold for a caller that gets around the
types.

Outside this package, lint reports:

- a value import or re-export of `Liquid` from `liquidjs`, including `import * as`
  (`@kbn/eslint/security_imports_restriction`);
- any import from a `liquidjs/*` subpath, such as one of its `dist` builds (same rule);
- loading liquidjs through `import()`, `require()`, `jest.requireActual()` or
  `import x = require()` (`@kbn/eslint/no_dynamic_liquidjs_imports`).

Type imports (`import type { Liquid } from 'liquidjs'`) and helpers such as `toValue` stay
allowed. Lint cannot see an engine built from an existing one at runtime (through
`engine.plugin(...)` or `engine.constructor`), so code review has to catch those.
