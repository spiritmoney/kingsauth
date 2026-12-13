# Using KingsAuth with coding agents

An AI coding agent can add KingsAuth to your app without questions. One command sets everything up, and every page of the docs is available as plain Markdown.

```text
Add KingsAuth to this app. Read /llms.txt first. Then run: npx kingsauth init --yes
```

## What you'll build

An app set up by your coding agent, and checked by `doctor`.

## Before you start

- An agent that can run commands in your project.
- A Postgres database address (`DATABASE_URL`).

## Steps

1. Paste this prompt into your agent. Replace the address with this site's address.

   ```text
   Add KingsAuth to this app.
   1. Read <this site>/llms.txt first. It lists every page of the docs.
   2. Run: npx kingsauth init --yes
   3. Run: npx kingsauth migrate
   4. Run: npx kingsauth doctor --json and fix anything it reports.
   5. Build sign-in and sign-up screens that call the routes under /api/auth.
   Do not invent options. Use only what the docs describe.
   ```

2. Let it work. `init`, `migrate` and `doctor` never wait for an answer when you pass `--yes`.
3. Review what it changed. Check the auth file and the route file.

## Test it

Ask the agent to run `npx kingsauth doctor --json`. Every check should say `ok`. Exit codes are `0` for success, `1` for a failed check and `2` for wrong usage.

## Behind the scenes

Errors are always `{ "error": { "code", "message" } }` with stable codes, so an agent can react to them reliably. The docs say what each route answers, so an agent does not have to guess.

## Next steps

- [llms.txt](llms.md): the map for assistants.
- [Quickstart](setup.md): the same steps for a person.
- [CLI](cli.md): every command and flag.
