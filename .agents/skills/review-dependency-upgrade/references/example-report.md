# Example report

A historical first-pass report for the original Renovate commit, before the compatibility fixes. Use it for length, tone and evidence labels. It does not describe the current PR head.

---

## memoize-one 6.0.0 → 7.0.0 ([#309651](https://github.com/elastic/kibana/pull/309651))

**Owner:** `@elastic/kibana-dashboards` (`renovate.json`). No other team's files are changed yet.
**Verdict:** Don't merge the original commit. The upgrade exposed Jest and lint failures; the proposed fixes are two Jest allowlist entries and two import changes.
**Confidence: 40/100** for the original commit, with those failures still present.

### What this package does
`memoize-one` wraps a function so that it remembers its most recent call: called again with the same arguments, it returns the cached result instead of running again. Kibana uses it to skip repeated work and to hand React the same object reference when nothing changed, which avoids re-renders.

Why this and not something we already have:
- **lodash `memoize`:** uses the first argument as the default cache key and does not evict by default. A custom resolver and cache policy can change that, but it is not a drop-in replacement.
- **React `useMemo`:** only works inside a function component. `memoize-one` also works at module level, in classes and in plain utilities.

```js
// src/platform/packages/private/kbn-tinymath/src/index.js
const memoizedParse = memoizeOne(parse);

function evaluate(expression, scope = {}, injectedFunctions = {}) {
  return interpret(memoizedParse(expression), scope, injectedFunctions);
}
```

Evaluating the same formula over many rows parses it once.

### Where Kibana uses it
23 files, 32 call sites in the checkout used for this review. Most avoid repeated work or keep references stable; those assumptions still need checking against the release changes.

| Area (owner) | Files | Runs in | Used for |
|---|---|---|---|
| Lens, `@kbn/tinymath`, unified search (Dashboards) | 10 | Browser; tinymath also on the server | Stable references for layers and field lists, the formula parser |
| Security Solution, session view, data table (several Security teams) | 10 | Browser | Column headers, field lists, timelines |
| ML job wizard and annotations (ML UX) | 3 | Browser | Chart and field API calls |

We use the default export, an optional custom equality function (12 call sites) and `.clear()` (once). Nothing imports its types, imports from `dist`, or mocks it in Jest.

### Could we drop it?
Yes, with a small in-house helper, but it costs more than this upgrade.

| Option | Drop-in? | Cost and side effects | Verdict |
|---|---|---|---|
| In-house helper, same signature | Yes | About 25 lines plus a test; same one-entry cache | Best if we want to stop owning it |
| `reselect` memoizer | No | Compares arguments one at a time, which three Security call sites can't use | Not a clean fit |
| lodash `memoize` | No | Cache never evicts; memory grows with every state change | Avoid |
| `useMemo` | No | Most call sites are outside function components | Site by site only |

The helper route means one import change in 23 files, reviews from three groups, and removing the `package.json` entry and the `renovate.json` rule. It would not remove the package from Kibana: `react-window` (through EUI) and `react-select` bring their own copies. The upgrade needs four files, so upgrading is cheaper.

### What changed, and what it means for us
v7 modernises the packaging; the memoization itself is the same.

| Change | Affects Kibana? | Why |
|---|---|---|
| Ships only as an ES module | **Yes** | Jest fails (seen in CI). Server loading is expected to work but hasn't run. Browser build passed in CI. |
| New named export `memoizeOne` | **Yes** | Trips a lint rule on our two `.js` importers (seen in CI). |
| Arguments compared with `Object.is` | No | Only `+0` and `-0` differ. None of the 20 default-comparison call sites takes a number (read in code). |
| Stricter types for equality functions | Unknown | Nothing imports `EqualityFn`, but type check hasn't run. |
| IE11 and Flow types dropped, CDN build removed | No | We use none of them. |

- **ES module only.** JavaScript has two module formats: ES modules (`import`/`export`) and CommonJS (`require`). v6 shipped both and v7 ships only the first, so every tool that loads the package has to read that format. Jest doesn't transform `node_modules` unless a package is on its allowlist. The server turns our `import` into `require()`, which works for an ES module on the Node version Kibana pins, and `query-string` is already loaded that way.
- **Named export.** Our lint rules flag a default import whose name equals a named export. v6 had no named export, so nothing was flagged. The rule only applies to `.js` files.

### Confidence: 40/100
- **Supports it:** all 32 call sites read; the API we use is unchanged; browser bundles built in CI; another ESM-only package already loads on the server.
- **Keeps it from 100:** the original commit failed Jest and lint in CI. The build canceled 89 of 100 jobs, so it did not establish the remaining coverage. No local Kibana boot had been run for this assessment.
- **Outside this score:** backport runtime and CI checks were not run.
- **Would raise it:** land the fixes on the PR, verify Jest and lint on the new head, and exercise an affected server path such as TSVB Math.

### What to do next
1. Add `memoize-one` to `transformIgnorePatterns` in the unit and integration Jest presets. Jest can't parse an ES module from `node_modules` otherwise; v6 shipped a CommonJS build.
2. Use `import { memoizeOne } from 'memoize-one'` in `kbn-tinymath/src/index.js` and the ML `annotations_table.js`. This only satisfies the lint rule; both exports are the same function.
3. Watch the first full CI run, then boot Kibana and render a TSVB Math aggregation, the one server-side use.
4. Reviewers: `@elastic/kibana-operations` for the Jest presets and `@elastic/search-ml-ux` for the ML file.

<details><summary>All usages (23 files)</summary>

| File | What it wraps or calls | Runs in | Confidence |
|---|---|---|---|
| `src/platform/packages/private/kbn-tinymath/src/index.js` | `parse` | Browser and server | Medium: boot Kibana and render a TSVB Math series |
| `x-pack/platform/plugins/shared/lens/public/state_management/utils.ts` | `getDatasourceLayers` | Browser | High |
| … | … | … | … |

</details>
