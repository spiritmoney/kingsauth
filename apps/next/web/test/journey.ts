// One person's walk through the dashboard, used by the demo and the real tests:
// make a project, copy its key once, make and revoke a key, look at the plan,
// switch it off and on, invite someone, rename and delete. It checks the
// pieces of the new screens as it goes: dialogs, toasts, tables, the sidebar.
import assert from "node:assert/strict";
import type { Page } from "playwright";

/** Opens a page of the project from the sidebar, which is in the menu drawer on a phone. */
export async function goTab(page: Page, device: string, label: string) {
  if (device === "phone") {
    await page.locator("#dash-menu").click();
    await page.getByRole("dialog", { name: "Dashboard menu" }).getByRole("link", { name: label, exact: true }).click();
  } else {
    await page.getByRole("complementary", { name: "Dashboard menu" }).getByRole("link", { name: label, exact: true }).click();
  }
  await page.getByRole("dialog").waitFor({ state: "detached" }).catch(() => {});
}

export async function newProject(page: Page, name: string) {
  await page.locator("#new-project").click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Project name").fill(name);
  await dialog.getByRole("button", { name: "Create a project" }).click();
  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
}

export async function takeKey(page: Page): Promise<string> {
  const dialog = page.getByRole("dialog", { name: "Copy your key now" });
  await dialog.waitFor();
  const key = (await page.locator("#revealed-key").innerText()).trim();
  assert.match(key, /^kwp_prj[0-9a-f]+_[0-9a-f]{40}$/);
  assert.match(await dialog.innerText(), /only time the whole key is shown/i);
  await dialog.getByRole("button", { name: "I have saved it" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.ok(!(await page.content()).includes(key.split("_")[2]), "the whole key is not on the page any more");
  return key;
}

export async function journey(page: Page, device: string, opts: { project: string; renamed: string; onlyProject: boolean }) {
  await newProject(page, opts.project);
  await takeKey(page);

  // Overview: stat cards, the first-run checklist, an empty chart.
  assert.match(await page.locator("#stat-usage").innerText(), /^0 of 1,000$/);
  assert.equal(await page.locator("#stat-keys").innerText(), "1");
  assert.match(await page.locator("#checklist").innerText(), /2 of 4 done/);
  await page.getByText("Nothing counted yet").waitFor();
  assert.match(await page.locator(".ka-crumbs").innerText(), /Dashboard\s*\/?\s*.*\s*/);

  // API keys: a table, a dialog to make one, the key shown once, a confirm before revoking, a toast after.
  await goTab(page, device, "API keys");
  await page.getByRole("heading", { name: "API keys" }).waitFor();
  assert.equal(await page.locator("table tbody tr").count(), 1);
  await page.locator("#create-key").click();
  const make = page.getByRole("dialog", { name: "Create a key" });
  await make.getByLabel("Name for the new key").fill("CI");
  await page.keyboard.press("Escape");
  await make.waitFor({ state: "detached" });
  await page.locator("#create-key").click();
  await make.getByLabel("Name for the new key").fill("CI");
  await make.getByRole("button", { name: "Create a key" }).click();
  await takeKey(page);
  await page.locator(".ka-toast", { hasText: "Key created." }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll("table tbody tr").length === 2);
  await page.getByRole("button", { name: "Revoke the key CI" }).click();
  await page.getByRole("dialog", { name: "Revoke this key?" }).getByRole("button", { name: "Revoke key" }).click();
  await page.waitForFunction(() => document.querySelectorAll("table tbody tr").length === 1);
  await page.locator(".ka-toast", { hasText: "Key revoked." }).waitFor();

  // Usage: this month against the free 1,000, and the months table.
  await goTab(page, device, "Usage");
  assert.match(await page.locator("#usage-text").innerText(), /^0 of 1,000$/);
  await page.getByRole("heading", { name: "Month by month" }).waitFor();

  // Plan: Free and Pro side by side, payments not live, a stand-in checkout.
  await goTab(page, device, "Plan");
  assert.match(await page.locator("#payments-not-live").innerText(), /Payments not live/i);
  assert.equal(await page.locator("#plan-badge").count(), 0, "Pro is not the current plan");
  await page.getByRole("button", { name: "Upgrade to Pro" }).click();
  assert.match(await page.locator("#payment-note").innerText(), /Payments are not live yet/);
  assert.match(await page.locator("#entitlement").innerText(), /current/i);

  // Settings: the kill switch asks first.
  await goTab(page, device, "Settings");
  assert.equal(await page.locator("#kill-state").textContent(), "On");
  await page.locator("#kill-button").click();
  await page.getByRole("dialog", { name: "Switch this project off?" }).getByRole("button", { name: "Switch off" }).click();
  await page.getByRole("button", { name: "Switch on" }).waitFor();
  assert.equal(await page.locator("#kill-state").textContent(), "Switched off");
  await page.getByRole("button", { name: "Switch on" }).click();
  await page.getByRole("button", { name: "Switch off" }).waitFor();

  // Team: invite in a dialog, roles as badges.
  await goTab(page, device, "Team");
  await page.locator("#invite").click();
  const invite = page.getByRole("dialog", { name: "Invite someone" });
  await invite.getByLabel("Email to invite").fill("bola@example.com");
  await invite.getByLabel("Role").selectOption("developer");
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await page.getByRole("cell", { name: "bola@example.com" }).waitFor();
  const unnamed = await page.evaluate(() => [...document.querySelectorAll("input,select,textarea")].filter((el) => !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label")).length);
  assert.equal(unnamed, 0, "every field has a label");

  // Settings again: rename, then delete with the name typed.
  await goTab(page, device, "Settings");
  await page.getByLabel("Project name").fill(opts.renamed);
  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByRole("heading", { level: 1, name: opts.renamed, exact: true }).waitFor();
  await page.getByLabel("Type the project's name to delete it").fill("wrong");
  await page.getByRole("button", { name: "Delete project" }).click();
  await page.getByText("That is not the project's name.").waitFor();
  assert.equal(await page.getByLabel("Type the project's name to delete it").getAttribute("aria-invalid"), null);
  await page.getByLabel("Type the project's name to delete it").fill(opts.renamed);
  await page.getByRole("button", { name: "Delete project" }).click();
  await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
  assert.equal(await page.getByRole("link", { name: opts.renamed }).count(), 0);
  if (opts.onlyProject) await page.getByText("No projects yet").waitFor();
}

/** Signs out from the top bar, or from the site menu on a phone. */
export async function signOut(page: Page, device: string) {
  if (device === "phone") {
    await page.getByRole("button", { name: "Open the menu" }).click();
    await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Sign out" }).click();
  } else {
    await page.getByRole("button", { name: "Sign out" }).click();
  }
  // Wait until the session is gone before the next page load.
  await page.waitForTimeout(1000);
}
