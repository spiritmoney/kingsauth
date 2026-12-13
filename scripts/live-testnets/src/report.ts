// What a run writes down: a JSON file, a Markdown table for the job summary,
// and a block in docs/release/testnet-runs.md.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface Step {
  name: string;
  status: "pass" | "fail" | "skip";
  detail?: string;
  hash?: string;
  explorerUrl?: string;
  gasUsed?: string;
  ms?: number;
}

export interface ChainRun {
  chain: string;
  name: string;
  chainId: number;
  mode: "live" | "local";
  address?: string;
  smartAddress?: string;
  startedAt: string;
  steps: Step[];
  /** Set when the whole chain was skipped (no funds, no secrets). */
  skipped?: string;
}

export const chainOk = (r: ChainRun) => !r.steps.some((s) => s.status === "fail");

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const icon = (s: Step["status"]) => (s === "pass" ? "passed" : s === "fail" ? "FAILED" : "skipped");

export function chainMarkdown(r: ChainRun): string {
  const lines = [`### ${r.name} (chain ${r.chainId}), ${r.mode === "local" ? "local rehearsal" : "live"}`, ""];
  if (r.skipped) return lines.concat([`Skipped: ${r.skipped}`, ""]).join("\n");
  if (r.address) lines.push(`Wallet: \`${r.address}\``, "");
  lines.push("| Step | Result | Transaction | Gas used | Notes |", "| --- | --- | --- | --- | --- |");
  for (const s of r.steps) {
    const tx = s.hash ? (s.explorerUrl?.startsWith("http") ? `[${s.hash.slice(0, 10)}...](${s.explorerUrl})` : `\`${s.hash.slice(0, 10)}...\``) : "";
    lines.push(`| ${cell(s.name)} | ${icon(s.status)} | ${tx} | ${s.gasUsed ?? ""} | ${cell(s.detail ?? "")} |`);
  }
  return lines.concat([""]).join("\n");
}

export function summaryMarkdown(runs: ChainRun[]): string {
  const head = ["## Test network run", "", "| Network | Result | Steps passed | Skipped | Failed |", "| --- | --- | --- | --- | --- |"];
  for (const r of runs) {
    const pass = r.steps.filter((s) => s.status === "pass").length, skip = r.steps.filter((s) => s.status === "skip").length, fail = r.steps.filter((s) => s.status === "fail").length;
    head.push(`| ${r.name} | ${r.skipped ? "skipped" : fail ? "FAILED" : "passed"} | ${pass} | ${skip} | ${fail} |`);
  }
  return head.concat(["", ...runs.map(chainMarkdown)]).join("\n");
}

const HEADER = `# Test network runs

What the live test network suite did, newest first. Each run is written by \`scripts/live-testnets\` (the \`live-testnets\` workflow, or a person running it by hand) and lists every step, the transaction on the network's explorer and the gas it used. A step that says "skipped" was not run, and the notes say why. Nothing here is real money: these are test networks.

`;

/** Puts a run at the top of the file and keeps the latest \`keep\` runs. */
export function recordRun(file: string, runs: ChainRun[], id: string, keep = 30): void {
  const block = `## Run ${id}\n\n${runs.map(chainMarkdown).join("\n")}\n`;
  let old = existsSync(file) ? readFileSync(file, "utf8") : "";
  old = old.startsWith("# Test network runs") ? old.slice(old.indexOf("## Run ")) : old;
  const blocks = old.includes("## Run ") ? old.split(/(?=^## Run )/m).filter((b) => b.startsWith("## Run ")) : [];
  writeFileSync(file, HEADER + [block, ...blocks].slice(0, keep).join("\n"));
}
