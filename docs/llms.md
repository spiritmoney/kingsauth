# llms.txt

`llms.txt` is a plain-text map of these docs, written for AI assistants. It lists every page with a one-line summary and holds the facts an assistant needs to set KingsAuth up.

```text
/llms.txt          a short map and the key facts
/llms-full.txt     every page in one file
/docs/<page>.md    any page as Markdown
```

## What you'll build

A way for your AI assistant to read the docs without scraping web pages.

## Before you start

Nothing. These files are public on this site.

## Steps

1. Give your assistant the address of `llms.txt`. It reads the map, then fetches the pages it needs.
2. For the whole docs in one go, give it `llms-full.txt`.
3. For one page, use **Copy as Markdown** at the top of the page and paste it into your assistant.
4. The same docs ship inside the package. After `npm install kingsauth`, they are in `node_modules/kingsauth/docs/`.

## Test it

Open `/llms.txt` in your browser. You see plain text, with links to Markdown pages.

## Behind the scenes

The docs are written once, in Markdown. This website, the Markdown copies and `llms-full.txt` are all built from the same files, so they cannot drift apart.

## Next steps

- [Using KingsAuth with coding agents](coding-agents.md): a prompt you can paste.
- [Quickstart](setup.md): the same steps an agent follows.
- [Reference](routes.md): every route.
