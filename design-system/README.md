# KingsAuth design system

KingsAuth is a framework-agnostic, universal authentication and authorization framework, built first for developers in the Loveworld Kingdom and then for everyone. It signs people in with KingsChat or email, decides what each person may do, and can give each user a wallet that facilitates Espees transactions.

KingsAuth ships no UI components: every app designs its own screens. This design system is how KingsAuth itself looks and sounds, on its documentation, website, sample apps and the wallet-service sign-up page. The components below serve those surfaces and the examples in the docs.

Tagline: *Authentication for the kingdom.*

## Content fundamentals

KingsAuth speaks to developers and to the people who sign in to their apps. Both deserve plain words.

- **Warm and plain.** Explain what something does in everyday words. "Your session ended" beats "Session token invalidated".
- **Short.** One idea per sentence. Button labels are verb first, sentence case: "Continue with KingsChat", "Get started".
- **Lowercase name in the wordmark** (`kingsauth`), "KingsAuth" in running text.
- **Say "user data"**, never "member data" or similar.
- **Wallets:** say "wallets that facilitate Espees transactions" and "the Espees network". Never name the underlying blockchain.
- **Never compare KingsAuth with other products.** Describe what it does on its own terms.
- **Safe by default in copy too:** sign-in messages never reveal whether an account exists ("If this address can receive email, we sent a message").
- No exclamation marks, no emoji, no hype.

| Do | Don't |
| --- | --- |
| Continue with KingsChat | Login via KingsChat SSO! |
| Fee covered by the app | Gasless meta-transaction |
| Sign-in expired. Try again. | Error 401: nonce invalid |

## Visual foundations

**Black and white, with three status tones.** There is no accent color. Hierarchy comes from type, space and hairlines, never from hue. The only hues are three muted status colours, `danger`, `success` and `warning`, used only for messages, form errors, destructive buttons and status tags (Badge, Callout, Toast, a field in error). A page where they appear anywhere else is wrong.

- **Colors** are six semantic tokens in two themes, plus the three status tones. Dark is the primary theme.
  - `bg` the ground, `surface` raised cards and inputs, `line` hairlines, `muted` secondary text, `fg` primary text and the primary button fill, `on-fg` text on an fg fill.
  - Body text is `fg` on `bg` or `surface`. Secondary text is `muted`. Never put `muted` on `line`.
- **Type** pairs JetBrains Mono for headings, labels, buttons and code with Inter for body text.
  - Display 44 and Heading 24 in mono 500. Labels are mono 12px capitals with 0.08em tracking in `muted`.
  - Body 16 / Inter / 1.5 line height; card copy 14; captions 13.
- **Space** runs on a 4px base: `space-1` 4 through `space-16` 64. Page padding is `space-14` (56px); sections are `space-12` (48px) apart.
- **Shape:** corners are square (`radius-none`) everywhere except text inputs (`radius-input`, 2px).
- **Lines, not shadows:** every border is a 1px `hairline` in `line`. No shadows, no gradients, no blur.
- **Sections are numbered:** `01 / Logo`, `02 / Color tokens`.
- **Controls** are 44px tall (`control-height`). The top bar is 57px (`nav-height`).
- **Accessibility:** text is at least 4.5:1 in both themes (`fg` about 17:1, `muted` above 6:1). `line` borders are about 1.3:1, kept for the hairline look; inputs and buttons stay legible through their label text and a 2px `fg` focus outline.

## Logo

The mark is an original K built from **six large blocks, two per stroke**: the stem is two tall blocks; the upper arm is two squares stepping up and right; the lower arm is two squares stepping down and right; 4px gaps between all blocks. White (`fg` dark) on dark grounds, black (`fg` light) on light. The wordmark is lowercase `kingsauth` in JetBrains Mono 500. Never recolor, round, outline or rearrange the blocks. Files are in the Logos asset group; in code use the `Logo` component.

## Code

Code is shown with a monochrome theme: keywords in weight 500, strings and numbers at 78% opacity, comments in `muted` italic, punctuation in `muted`. No hue. The classes (`tok-k`, `tok-s`, `tok-n`, `tok-c`, `tok-p`, `tok-f`, `tok-a`) are in `components/bundle.css`, and a code panel is a `.ka-code`.

## Iconography

KingsAuth has no icon set. Interfaces use words, not icons. Where a shape is needed, build it from the mark's geometry: square blocks on a 24px tile with 4px gaps.

## Components

All components are in `components/bundle.js` as `window.KingsAuth` and expect React 18 on the page. Load `tokens.css` and `components/bundle.css` first. They are for KingsAuth's own docs, website, sample apps and sign-up page only; the `kingsauth` package ships no components.

| Component | Use |
| --- | --- |
| `Button` | Primary (one per screen), secondary, outline (KingsChat) |
| `TextField` | Labelled input, the only rounded corner |
| `Logo` | Mark with or without the wordmark |
| `SectionLabel` | Numbered mono capitals |
| `FeatureGrid` | Joined cells: number, title, one line |
| `SignInCard` | KingsChat and email as equals |
| `CodePanel` | Mono code sample, no syntax colors |
| `TopBar` | Mark, wordmark, lowercase links, hairline rule |
| `AnnouncementBar` | One line above the top bar, `fg` fill, one link |
| `VersionBadge` | The current version in a hairline tag |
| `Badge`, `Chip` | A status or role word; a name (framework, database) |
| `Callout` | Note, tip, warning, danger and success set into text |
| `Breadcrumbs`, `PrevNext` | Where you are; the page before and after |
| `Tabs` | Code or content variants, arrow-key navigable |
| `Dialog`, `Drawer`, `SearchDialog` | Overlays that trap focus and close on Esc |
| `Toast` | A short message after an action |
| `EmptyState`, `Skeleton` | Nothing yet; still loading |
| `Sidebar`, `ProjectSwitcher` | Collapsible menu groups; the project picker |
| `Table`, `Stat` | Keys, members and usage; a number with context |
| `Marquee`, `MockupCard` | Rows of names that drift; a feature drawn as a small window |

## Sign-in screens in docs and samples

Apps build their own sign-in screens. In KingsAuth's docs and sample apps, the example sign-in screen offers KingsChat and email as equals: an outline "Continue with KingsChat" button, an `or` divider, then email (password, one-time code or magic link). A passkey option appears when one is available. One primary action per screen; every error has a retry path.
