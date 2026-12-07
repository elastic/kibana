# Security Solution split: TypeScript profile

The four-package extraction reduces the `security_solution` TypeScript project's JS/TS root-file count by **568 files (3.8%)** in this checkout. The new projects are independently type checked and cached, but the plugin still depends on them, so this change alone does not remove the plugin from downstream CI selection.

![Before and after JS/TS project sizes](./security_solution_split_profile.svg)

| Project | Before root files | After root files |
| --- | ---: | ---: |
| `security_solution` | 14,994 | 14,426 |
| Detection contracts | — | 274 |
| Entity analytics contracts | — | 131 |
| Endpoint contracts | — | 129 |
| Security data generator | — | 42 |

The file counts use the include/exclude rules in each `tsconfig.json`. The before count was reconstructed from the base revision's tracked files under the plugin plus the same 18 shared typing files included in both revisions; the after counts were read with TypeScript's config parser. The new package total is eight files higher than the plugin reduction because of package entry points and tests added during extraction.

The post-split compiler trace shows where the isolated plugin check spent time on this River VM:

![Post-split TypeScript compiler flame chart](./security_solution_after_flame_chart.svg)

Command: `GOMEMLIMIT=8GiB node node_modules/typescript-7/bin/tsc -p x-pack/solutions/security/plugins/security_solution/tsconfig.type_check.json --noEmit --generateTrace /tmp/security_solution_after_trace --pretty false`. Wall time was **314.7 seconds**; peak observed RSS was about **16 GiB**. The chart renders source-file and type-relation checks longer than 100 ms across the four checker threads in the trace. The raw trace is omitted because it occupies 874 MiB.

The earlier investigation reported about 60 seconds for `security_solution` within a 454-second uncached build and a 12,549-file graph node. That run used a different build mode and environment, so its timing and graph-node file count cannot be compared directly with this isolated trace or these root-file counts. The 3.8% reduction is a measured project-size change; this profile does not establish a wall-time speedup. A same-machine, same-command before/after build is still needed to measure that effect.
