# @kbn/isomer-theme

The EUI Borealis theme for Kibana's Isomer primitive packs, as a [Distillate](https://github.com/elastic/distillate) instance.

- `isomerDistillery`: what packs author styles against (`createStyleModule`, `tokens`). Its values come from `src/borealis_tokens.generated.ts`, which `scripts/generate_borealis_tokens.js` computes from the installed EUI theme as `useEuiTheme()` would. A test fails when an EUI upgrade changes them; rerun the script. When `@elastic/design-tokens` ships, only `src/to_token_values.ts` and the script change.
- `isomerPackDistillery`: the pack `distillery` Kibana's packs declare. The runtime merges it with every other pack's distillery into one style adapter; it adds the `.isomer` root styles to each render and applies the Borealis dark variation for the render's scheme.
- `classNames`: resolves handles in a primitive's `react` renderer.
- `createIsomerStyleContext({ root })`: the React render context that writes the CSS of the handles a render resolves to one `<style>` in `root`, a document (the default) or a shadow root. `createKibanaIsomerRuntime` uses it for the document, so hosts need it only for a shadow root.

Colors resolve through `light-dark()`, which follows the wrapper's `data-theme`. Hosts must render with `theme` set from Kibana's color mode; without it, the page's `color-scheme` decides. Shadows aren't colors, so `light-dark()` can't carry them: they switch on `data-theme='dark'` alone and stay light without it.

High contrast mode is not supported yet: `light-dark()` has no contrast branch, so it needs a third token set and its own override.
