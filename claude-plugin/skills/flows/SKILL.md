---
name: flows
description: Describe business flows of a project (placing an order and paying, refunds, delivery, admin menu management) in plain language on JERRY's project map, with read-only flow analysts, at the user's request. Use only when the user asks to describe or explain how a project's processes work, or runs /jerry:flows; never on your own.
---

# Describe business flows on the project map

A business flow is Claude's account of how something works in a project, written for someone who does not
read code: a title, a short summary and a flowchart of up to 20 blocks (a start, the screens and forms a person
sees or fills in, actions, decisions with `Tak` / `Nie` branches, one or more ends) joined by up to 30 arrows,
loops back included. Each block says who acts and what happens, tied to nodes of JERRY's project map with
`path:line` evidence. Read-only flow analysts write them; JERRY checks the structure and stores each one as a
draft. Only the user accepts or deletes a flow, in the dashboard.

This skill runs only when the user asks for it. Never start it on your own, and never redo a flow whose cited
files changed (a stale flow) unless the user asks for that flow.

## 1. Read the scope

- Call `get_state` for the project.
- Call `get_project_map` with `flows: true` for the current project, or for its workspace when the project is
  part of one (pass `workspace`), and name that scope to the user. Without a map (the project is not added to
  JERRY, or the first scan has not finished), say so and stop.

## 2. Propose flows

From the map answer, propose up to 8 candidate flows, in the user's language. Look at the contexts (customer,
admin, seller, public), the routes and pages customers and admins use, and the models many routes reach. For
each candidate give:

- a name in the user's words ("Placing an order and paying");
- one line on what it covers;
- its entry point on the map (a route or a page);
- whether a flow like it already exists (its id, and whether it is accepted, a draft or stale).

Redoing an accepted flow under the same title (for example an older flow written as a list of steps, which the
dashboard shows as a chain) is refused until the user deletes the old one in the dashboard; tell the user so
when you propose it, or propose another title.

## 3. Ask the user

Ask which flows to describe; use AskUserQuestion when it is available, with several answers allowed. Do not
start anything before they answer. Describe only what they pick.

## 4. Run the flow analysts (at most three at a time)

Start the picked flows in batches of at most three `jerry:jerry-flow-analyst` subagents, all of a batch in one
message, each with the Task/Agent tool. Give each one:

- the scope (the repository path or the workspace name);
- the flow's name;
- its entry node (the route or page id from the map);
- the language to write in (the user's language);
- the existing flows to avoid duplicating.

- Never more than three subagents at a time. JERRY warns on a fourth.
- Their model and effort are the user's choice (dashboard, on this skill's page); do not pass a model
  yourself.
- Analysts only read and submit with `submit_flow`. Do not ask them to edit, run commands, accept or delete
  anything.

## 5. Report each batch

After each batch, tell the user per flow: saved as draft `FLW-n` with its title, or refused and why (JERRY's
last reason). When the reason is an accepted flow with the same title, tell the user that only they can delete
it in the dashboard before the flow is redone. Then start the next batch, if any.

## 6. Hand over

Tell the user where the drafts are: in the JERRY dashboard (`jerry ui`), on the project's map, under Flows
(Przepływy in Polish). There they read each flow and its evidence, and accept or delete it. Accepted flows
are what Claude reads later through `get_project_map`.

Never accept or delete a flow yourself, and leave Git to the user.
