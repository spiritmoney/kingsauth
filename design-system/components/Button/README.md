# Button

Square, mono-labelled buttons in three variants. **Primary** (fg fill, on-fg text) at most once per screen, for the thing the screen is for. **Outline** (fg border) is for "Continue with KingsChat" and other choices of equal weight. **Secondary** (line border) is for quiet actions such as "Docs" or "Continue with email". Labels are sentence case, verb first. Height is `control-height` (44px), corners are `radius-none`. Pass `block` to fill the width of a card.

Two more variants for the app: `danger` (outline in the danger tone, for destructive actions only) and `ghost` (no border, `muted` text, for quiet actions in bars and drawers).
