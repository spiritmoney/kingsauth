// Browser checks for the design system's rules, read from what the page draws.
// Used by the dashboard's and the docs site's browser tests.
import assert from "node:assert/strict";

/** Fails when the current page, in its current theme, breaks a rule of design-system/README.md. */
export async function designRules(page, where) {
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  const bad = await page.evaluate(() => {
    const out = [];
    const grey = (c) => {
      const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/.exec(c);
      return !m || m[4] === "0" || (m[1] === m[2] && m[2] === m[3]);
    };
    const name = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "");
    for (const el of document.querySelectorAll("body, body *")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none") continue;
      // Black and white only: every colour the page draws is a grey. The three status tones (danger, success, warning)
      // are allowed only in a status context: a status tag, callout or toast, a destructive button, a field in error.
      const inStatus = !!el.closest('[data-kind="danger"], [data-kind="success"], [data-kind="warning"], .ka-btn-danger, .ka-field-error, [aria-invalid="true"], [data-status]');
      if (!inStatus) for (const prop of ["color", "backgroundColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "outlineColor"]) {
        if (!grey(cs[prop])) out.push(`${name(el)} ${prop} ${cs[prop]}`);
      }
      if (cs.boxShadow !== "none") out.push(`${name(el)} has a shadow`);
      if (cs.backgroundImage !== "none") out.push(`${name(el)} has a background image or gradient`);
      // Square corners, except 2px on text inputs.
      const textInput = el instanceof HTMLInputElement && ["text", "email", "password", "search"].includes(el.type);
      const want = textInput ? "2px" : "0px";
      for (const corner of ["borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"]) {
        if (cs[corner] !== want) out.push(`${name(el)} ${corner} ${cs[corner]}, wanted ${want}`);
      }
      // Controls are 44px tall.
      if (el.matches("button, .ka-btn, input.ka-input, select.ka-input") && el.offsetParent && !el.closest("[hidden]")) {
        const height = el.getBoundingClientRect().height;
        if (Math.abs(height - 44) > 0.5) out.push(`${name(el)} is ${height}px tall, wanted 44`);
      }
    }
    // Mono for headings, buttons and labels; Inter for body text.
    const font = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily : ""; };
    if (!/JetBrains Mono/.test(font("h1"))) out.push("h1 is not in JetBrains Mono: " + font("h1"));
    if (!/JetBrains Mono/.test(font("button.ka-btn"))) out.push("buttons are not in JetBrains Mono");
    if (document.querySelector(".ka-label") && !/JetBrains Mono/.test(font("label.ka-label, .ka-label"))) out.push("labels are not in JetBrains Mono");
    if (!/Inter/.test(font("body"))) out.push("body text is not in Inter");
    // The top bar is 57px (it may wrap on a phone) and carries the lowercase wordmark.
    const bar = document.querySelector(".ka-topbar");
    if (innerWidth > 860 && (!bar || Math.abs(bar.getBoundingClientRect().height - 57) > 0.5)) out.push("the top bar is not 57px tall");
    if (document.querySelector(".ka-topbar .ka-logo-word")?.textContent !== "kingsauth") out.push("the wordmark is not lowercase kingsauth");
    return out;
  });
  assert.deepEqual(bad.slice(0, 12), [], `${where} (${theme} theme) breaks the design system`);
  const loaded = await page.evaluate(async () => { await document.fonts.ready; return ["Inter", "JetBrains Mono"].map((f) => document.fonts.check(`16px "${f}"`)); });
  assert.deepEqual(loaded, [true, true], "both fonts load");
}

/** Dark is the default; the toggle switches to light, is remembered, and light follows the rules too. */
/** Clicks the theme button. On a phone the button sits in the menu drawer, so open that first and close it after. */
async function clickTheme(page, name) {
  const direct = page.getByRole("button", { name });
  if (await direct.first().isVisible().catch(() => false)) { await direct.first().click(); return; }
  await page.getByRole("button", { name: "Open the menu" }).click();
  await page.getByRole("dialog").getByRole("button", { name }).click();
  if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
}

export async function bothThemes(page, where) {
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "dark is the default");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(10, 10, 10)");
  await clickTheme(page, "Switch to the light theme");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(250, 250, 250)");
  await designRules(page, where);
  await page.reload();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light", "the choice is remembered");
  await clickTheme(page, "Switch to the dark theme");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
}

/** Keyboard: the first Tab stop is the skip link, a focused control shows a 2px fg ring, and the link works. */
export async function keyboardPath(page) {
  // Start from the top of the page, as a person who has just arrived would.
  await page.evaluate(() => { document.body.setAttribute("tabindex", "-1"); document.body.focus(); document.body.removeAttribute("tabindex"); });
  await page.keyboard.press("Tab");
  const first = await page.evaluate(() => document.activeElement?.className);
  assert.equal(first, "skip", "the first Tab stop is the skip link");
  const ring = await page.evaluate(() => { const cs = getComputedStyle(document.activeElement); return [cs.outlineStyle, cs.outlineWidth]; });
  assert.deepEqual(ring, ["solid", "2px"], "a visible 2px focus ring");
  await page.keyboard.press("Enter");
  const landed = await page.evaluate(() => document.activeElement?.id);
  assert.ok(landed === "main" || landed === "content", `the skip link moves focus to the page, not ${landed}`);
}
