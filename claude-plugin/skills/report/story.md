# The change story in a JERRY implementation report

The `story` tells the user what the task changed for people, without code. The dashboard and `jerry report`
show it first, as your account, and the user accepts it with the report. JERRY's own evidence stays next to it,
and the final report reuses the accepted story: you write it once, here.

## Fields

1 to 8 points. Each point has:

| Field | Content |
|---|---|
| `title` | the behaviour that changed, in a few words (max 120 characters) |
| `before` | how it worked before the change (max 200) |
| `after` | how it works now (max 200) |
| `audience` | who notices it: `end-user`, `admin`, `api-client`, `developer` or `nobody` |
| `audienceNote` | optional: who exactly, in the user's terms, such as "klient sklepu" (max 60) |
| `paths` | the 1 to 10 files the point rests on, each written exactly as a `path` in the report's `changes` |

## How to write it

- One point per behaviour, not per file: the files that make one behaviour work belong to one point.
- `before` and `after` are concrete, and a non-programmer can picture them. `before`: "An order with an empty
  basket went through." `after`: "The customer sees 'Your basket is empty'." No file names, function names or
  jargon in them.
- `audience` is who notices the difference. Use `nobody` only for a change with no visible effect at all
  (renames, tests, tooling), never for a change to behaviour, security, an API or data.
- Every point names the files it rests on, and every changed file should be under some point. JERRY refuses a
  path that is not in `changes`, lists the changed files no point explains, and flags a `nobody` point whose
  files have open findings.
- Say only what the changes show: no promises, no praise, nothing that is planned for later.
- Write `title`, `before`, `after` and `audienceNote` in the user's language (`preferences.qaLanguage` from
  `get_state`: Polish for `pl`, the default; English for `en`) and set the report's `qaLanguage` to it. Paths,
  commands, UI labels and code stay as they are.
- A task that changed only docs or tooling: a single honest point is fine.
