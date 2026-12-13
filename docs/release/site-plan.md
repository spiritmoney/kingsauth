# Site plan

This is the plan for rebuilding the KingsAuth website, docs and dashboard. It is written before the build and says what we are taking from the reference site named in the owner's brief, and what we are not.

## What could not be done

The reference site could not be opened from the build environment: the network blocked it, and its source is in a repository outside this project, which the build may not read. So this plan rests on two things: the owner's brief, which describes the reference closely, and general knowledge of how well-made developer sites are put together. Nothing below was copied. When the owner has a screenshot or a note of something the brief missed, it goes in the list at the end.

## What we take

### Landing page

- **A short sequence with one idea each.** Announcement, hero, features, how it looks in code, what it works with, the big idea (wallets), the hosted product, security, plans, questions, a closing call to action, footer. Pricing comes late, after the reader knows what they would pay for. The old page went from a summary straight to plans, which is the main thing to fix.
- **A command box in the hero** with tabs for different readers: a person in a terminal, an AI coding agent, and a file for agents. The first thing a developer wants is the command to run.
- **Feature cards that show the thing.** Each card has a small mock drawn in HTML and CSS of what the feature looks like in use: a sign-in button, a code input, a role chip. A mock says more than a sentence.
- **A real code sample** of the whole auth file, so a reader can judge the size of the job.
- **Scrolling rows of what it works with**, grouped by kind, paused on hover and still when the reader asks for less motion.
- **A closing call to action** that repeats the command.
- **Quiet motion.** Short reveals and hover states, nothing that moves on its own except the rows of names.

### Docs

- **A sidebar with collapsible groups**, a breadcrumb on every page, and a sticky "On this page" list that marks where you are.
- **Page tools:** copy the page as Markdown, open it in an AI assistant, edit on GitHub, previous and next.
- **Search as a dialog** opened with the keyboard (Ctrl or Command K).
- **Tabs on code**, so a reader picks a framework once and every page remembers it.
- **Callouts** for notes, tips, warnings and danger.
- **An "Ask AI" panel** that is honest about what it is: links to `llms.txt`, `llms-full.txt` and a button that copies the page. It has no live AI service behind it.
- **Pages that are tasks.** What you will build, what you need, the steps, how to test it, what happens behind the scenes, what to read next.
- **Depth.** One page per method, per database, per framework, per wallet task, so a reader never has to dig through one long page.

### Dashboard

- **A sidebar with a project switcher**, so many projects feel natural.
- **An overview** that answers "is it working?" at a glance: stat cards, a usage chart, recent activity.
- **Proper tables** for keys and members, dialogs for anything that creates or destroys, toasts after actions, skeletons while loading, empty states that say what to do next.
- **A first-run checklist** that walks a new person from nothing to their first wallet.
- **A danger zone** for the kill switch and deletion, each behind a confirmation.
- **A sign-in page with a product panel** beside the card, so the first screen is not bare.

## What we leave out

- Anything that is not in KingsAuth today. No login with providers we do not have, no analytics we do not collect, no live AI assistant, no customer logos, no download counts, no stars, no testimonials.
- Any name of, or comparison with, other products, in the site, the docs or the dashboard.
- Hue. The reference may use colour freely. We stay black and white, and add only three muted status tones for messages, form errors, destructive buttons and status tags.

## How it is built here

1. Design system first: status tokens, a monochrome code theme, and 21 new components, each with a README and a preview. Apps get copies.
2. Landing page, then docs site shell, then the pages, then the dashboard.
3. `docs/STYLE.md` before any page is written. Every page is then written to it.
4. A reader with no knowledge of the repository reviews the built site twice, once as a developer new to auth and once as a non-technical founder, and every confusing line is fixed. The before and after is in `docs/release/docs-review.md`.
5. Browser tests on a desktop and a phone, in both themes. Lighthouse on the landing page, a docs page and the dashboard overview.

## Open items for the owner

- Anything the brief did not say about the reference site that you want matched.
- The real GitHub address for "Edit on GitHub" and the footer. We use `https://github.com/spiritmoney/kingsauth` until told otherwise.
- A changelog. The footer links to `CHANGELOG.md` in the repository, which is the only changelog that exists.
