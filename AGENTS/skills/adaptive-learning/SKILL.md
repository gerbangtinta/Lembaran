---
name: adaptive-learning
description: >
  How Lembaran's agents evolve long-term architectural memory across sessions without bloat. USE FOR:
  writing or consolidating AGENTS/LEARNED.md, refreshing AGENTS/PATTERNS.md, deciding whether something
  is a durable lesson or noise, or answering "do you remember". DO NOT USE FOR: day-to-day code history
  (CHANGELOG-DEV.md) or current app state (DEVNOTES.md).
license: GPL-3.0-only
---

# Adaptive learning

The point is not to remember more. It is to **be more right next time** without carrying more.

Two surfaces, two jobs:

| Surface | Holds | Changes |
| --- | --- | --- |
| `AGENTS/LEARNED.md` | durable lessons, one line each, capped at 200 lines | when a durable lesson is proven, then consolidated |
| `AGENTS/PATTERNS.md` | the patterns Lembaran actually uses, each with a real file pointer and a reason | when a lesson survives consolidation |

Product direction lives in `AGENTS/PLAN.md`, written in the user's words.

## What counts as a lesson

Write it down only if all four are true:
1. It is **durable** (still true next month).
2. It is **architectural or procedural** (direction, performance trap, boundary rule, user correction, binary/GPU invariant).
3. It is **not already** in `PLAN.md` or `PATTERNS.md`.
4. It **changes what an agent would do** differently.

At most **three new lessons per turn**.

## What is not a lesson

- Current state of the code → `DEVNOTES.md`.
- What shipped → `CHANGELOG.md` / `CHANGELOG-DEV.md`.
- A one-off preference for a single variable → nothing.
- A library name, version, or measured size → `FRAMEWORK.md`.

## The line format

```
- <trigger> → <imperative rule, one clause> · proven: <where it held, e.g. "2026-12-15, Lembaran.Ooxml">
```

One line. No paragraphs. If a lesson needs a paragraph, it belongs in `PATTERNS.md` as a pattern.

## Consolidation

`AGENTS/LEARNED.md` has a hard cap of **200 lines**. Before exceeding the cap:
1. Promote lessons that have become codebase rules into `AGENTS/PATTERNS.md` with a real file pointer.
2. Move current-state facts into `AGENTS/DEVNOTES.md`.
3. Move product-direction shifts into `AGENTS/PLAN.md` only with user agreement.
4. Delete the rest and record one line in `AGENTS/CHANGELOG-DEV.md`:
   `Consolidated LEARNED: n lines → m; k promoted to PATTERNS, j dropped.`

## Reading it back

- At the start of a task, read `AGENTS/PLAN.md` (open version) and skim `AGENTS/LEARNED.md`.
- Read `AGENTS/PATTERNS.md` whenever touching architecture, engines, GPU, or cross-package boundaries.
- A lesson is only trusted if it is written in the file.
