// `kingsauth generate`: writes KingsAuth's tables in the format your ORM
// understands, so you can query them with your own tools or let your ORM
// own the migrations. Everything is derived from src/schema.ts and matches
// migrations/ exactly (checked by test/cli.test.ts).
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { schema, type Field, type Model } from "../schema.ts";
import { listMigrations } from "../migrate.ts";
import { UsageError, type Ctx } from "./util.ts";

export const orms = ["prisma", "drizzle", "typeorm", "sql"] as const;
export type Orm = (typeof orms)[number];

// Relations, unique keys and indexes, matching the files in migrations/.
const relations: Record<string, { field: string; to: string }[]> = {
  account: [{ field: "userId", to: "user" }],
  session: [{ field: "userId", to: "user" }],
  passkey: [{ field: "userId", to: "user" }],
  two_factor: [{ field: "userId", to: "user" }],
  backup_code: [{ field: "userId", to: "user" }],
  account_reset: [{ field: "userId", to: "user" }],
  wallet: [{ field: "userId", to: "user" }],
  wallet_tx: [{ field: "walletId", to: "wallet" }, { field: "userId", to: "user" }],
  wallet_run: [{ field: "userId", to: "user" }],
  wallet_session: [{ field: "walletId", to: "wallet" }, { field: "userId", to: "user" }],
  org_unit: [{ field: "orgId", to: "organization" }],
  org_member: [{ field: "orgId", to: "organization" }, { field: "userId", to: "user" }],
  org_invitation: [{ field: "orgId", to: "organization" }],
  api_key: [{ field: "userId", to: "user" }],
};
const uniques: Record<string, string[][]> = {
  user: [["email"]],
  account: [["providerId", "providerAccountId"]],
  session: [["tokenHash"]],
  verification: [["value"]],
  passkey: [["credentialId"]],
  two_factor: [["userId"]],
  backup_code: [["codeHash"]],
  account_reset: [["userId"], ["tokenHash"]],
  wallet: [["userId", "chain"], ["chain", "address"]],
  wallet_run: [["userId", "chain"]],
  organization: [["slug"]],
  org_member: [["orgId", "userId", "unitId"]],
  org_invitation: [["tokenHash"]],
  api_key: [["keyHash"]],
  scim_token: [["tokenHash"]],
  scim_link: [["orgId", "kind", "resourceId"]],
  oidc_token: [["tokenHash"]],
  oidc_consent: [["userId", "clientId"]],
};
const indexes: Record<string, { name: string; fields: string[] }[]> = {
  account: [{ name: "account_user_id_idx", fields: ["userId"] }],
  session: [{ name: "session_user_id_idx", fields: ["userId"] }, { name: "session_expires_at_idx", fields: ["expiresAt"] }],
  verification: [{ name: "verification_identifier_idx", fields: ["identifier"] }, { name: "verification_expires_at_idx", fields: ["expiresAt"] }],
  user: [{ name: "user_created_at_idx", fields: ["createdAt"] }, { name: "user_last_active_at_idx", fields: ["lastActiveAt"] }],
  audit_event: [{ name: "audit_event_user_id_idx", fields: ["userId", "createdAt"] }, { name: "audit_event_created_at_idx", fields: ["createdAt"] }],
  rate_limit: [{ name: "rate_limit_expires_at_idx", fields: ["expiresAt"] }],
  passkey: [{ name: "passkey_user_id_idx", fields: ["userId"] }],
  backup_code: [{ name: "backup_code_user_id_idx", fields: ["userId"] }],
  account_reset: [{ name: "account_reset_execute_at_idx", fields: ["executeAt"] }],
  wallet_tx: [{ name: "wallet_tx_wallet_created_idx", fields: ["walletId", "createdAt"] }, { name: "wallet_tx_user_id_idx", fields: ["userId"] }],
  wallet_run: [{ name: "wallet_run_expires_at_idx", fields: ["expiresAt"] }],
  wallet_usage: [{ name: "wallet_usage_at_idx", fields: ["at"] }],
  wallet_session: [{ name: "wallet_session_user_chain_idx", fields: ["userId", "chain"] }, { name: "wallet_session_expires_at_idx", fields: ["expiresAt"] }],
  org_unit: [{ name: "org_unit_org_id_idx", fields: ["orgId"] }],
  org_member: [{ name: "org_member_user_id_idx", fields: ["userId"] }],
  org_invitation: [{ name: "org_invitation_org_id_idx", fields: ["orgId"] }, { name: "org_invitation_expires_at_idx", fields: ["expiresAt"] }],
  deletion_request: [{ name: "deletion_request_delete_at_idx", fields: ["deleteAt"] }],
  consent: [{ name: "consent_user_id_idx", fields: ["userId", "createdAt"] }],
  sentinel_hit: [{ name: "sentinel_hit_key_idx", fields: ["key", "at"] }, { name: "sentinel_hit_expires_at_idx", fields: ["expiresAt"] }],
  sentinel_block: [{ name: "sentinel_block_expires_at_idx", fields: ["expiresAt"] }],
  sentinel_state: [{ name: "sentinel_state_expires_at_idx", fields: ["expiresAt"] }],
  log_outbox: [{ name: "log_outbox_created_at_idx", fields: ["createdAt"] }],
  oidc_token: [{ name: "oidc_token_user_id_idx", fields: ["userId"] }, { name: "oidc_token_expires_at_idx", fields: ["expiresAt"] }],
  scim_token: [{ name: "scim_token_org_id_idx", fields: ["orgId"] }],
  scim_link: [{ name: "scim_link_external_idx", fields: ["orgId", "kind", "externalId"] }],
  api_key: [{ name: "api_key_user_id_idx", fields: ["userId"] }, { name: "api_key_org_id_idx", fields: ["orgId"] }],
};
const defaults: Record<string, Record<string, string>> = {
  user: { name: "''", emailVerified: "false", createdAt: "now()", updatedAt: "now()", lastActiveAt: "now()" },
  account: { createdAt: "now()", updatedAt: "now()" },
  session: { createdAt: "now()", lastActiveAt: "now()" },
  verification: { attempts: "0", createdAt: "now()" },
  audit_event: { createdAt: "now()" },
  rate_limit: { count: "0" },
  passkey: { counter: "0", name: "''", backedUp: "false", createdAt: "now()" },
  two_factor: { totpEnabled: "false", totpLastStep: "0", createdAt: "now()", updatedAt: "now()" },
  backup_code: { createdAt: "now()" },
  account_reset: { reason: "''", createdAt: "now()" },
  wallet: { account: "'eoa'", createdAt: "now()", updatedAt: "now()" },
  wallet_tx: { kind: "'native'", createdAt: "now()", updatedAt: "now()" },
  wallet_run: { createdAt: "now()" },
  wallet_session: { asset: "''", resetMinutes: "0", removal: "'none'", createdAt: "now()", updatedAt: "now()" },
  organization: { createdAt: "now()", updatedAt: "now()" },
  org_unit: { createdAt: "now()", updatedAt: "now()" },
  org_member: { unitId: "''", createdAt: "now()", updatedAt: "now()" },
  org_invitation: { unitId: "''", createdAt: "now()" },
  api_key: { orgId: "''", createdAt: "now()" },
};

const pascal = (s: string) => s.replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase());
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const entries = () => Object.entries(schema) as [string, Model][];
const isSingleUnique = (model: string, field: string) => (uniques[model] ?? []).some((u) => u.length === 1 && u[0] === field);

function prisma(): string {
  const type: Record<Field["type"], string> = { string: "String", boolean: "Boolean", integer: "Int", bigint: "BigInt", timestamp: "DateTime", json: "Json" };
  const dflt: Record<string, string> = { "''": '@default("")', "'native'": '@default("native")', "'eoa'": '@default("eoa")', "'none'": '@default("none")', false: "@default(false)", "now()": "@default(now())", "0": "@default(0)" };
  const out = [
    "// KingsAuth tables, generated by `npx kingsauth generate --orm prisma`.",
    "// Paste these models into schema.prisma. Model names start with Auth so",
    "// they do not clash with your own models.",
    "",
  ];
  for (const [name, m] of entries()) {
    const model = "Auth" + pascal(name);
    const lines: string[] = [];
    for (const [fname, fd] of Object.entries(m.fields)) {
      const attrs = [fname === "id" ? "@id" : "", isSingleUnique(name, fname) ? "@unique" : ""];
      const d = defaults[name]?.[fname];
      if (d) attrs.push(dflt[d]);
      if (fd.type === "timestamp") attrs.push("@db.Timestamptz(6)");
      if (fd.column !== fname) attrs.push(`@map("${fd.column}")`);
      lines.push([`  ${fname}`, type[fd.type] + (fd.optional ? "?" : ""), ...attrs.filter(Boolean)].join(" "));
    }
    for (const r of relations[name] ?? []) {
      lines.push(`  ${r.to} Auth${pascal(r.to)} @relation(fields: [${r.field}], references: [id], onDelete: Cascade, onUpdate: NoAction)`);
    }
    // Back-relations on the parent.
    for (const [child, rs] of Object.entries(relations)) {
      for (const r of rs) {
        if (r.to !== name) continue;
        // A unique foreign key is one-to-one: Prisma wants a single, optional field.
        if (isSingleUnique(child, r.field)) lines.push(`  ${camel(child)} Auth${pascal(child)}?`);
        else lines.push(`  ${camel(child)}s Auth${pascal(child)}[]`);
      }
    }
    lines.push("");
    for (const u of uniques[name] ?? []) if (u.length > 1) lines.push(`  @@unique([${u.join(", ")}], map: "${m.table}_${u.map((f) => m.fields[f].column).join("_")}_key")`);
    for (const ix of indexes[name] ?? []) lines.push(`  @@index([${ix.fields.join(", ")}], map: "${ix.name}")`);
    lines.push(`  @@map("${m.table}")`);
    out.push(`model ${model} {`, ...lines, "}", "");
  }
  out.push(
    "// Written by `npx kingsauth migrate`. Keep it here so Prisma does not drop it.",
    "model AuthMigration {",
    "  version   String   @id",
    "  name      String",
    "  checksum  String",
    '  appliedAt DateTime @default(now()) @map("applied_at") @db.Timestamptz(6)',
    "",
    '  @@map("kingsauth_migrations")',
    "}",
    "",
  );
  return out.join("\n");
}

function drizzle(): string {
  const col: Record<Field["type"], (c: string) => string> = {
    string: (c) => `text("${c}")`,
    boolean: (c) => `boolean("${c}")`,
    integer: (c) => `integer("${c}")`,
    bigint: (c) => `bigint("${c}", { mode: "number" })`,
    timestamp: (c) => `timestamp("${c}", { withTimezone: true, mode: "date" })`,
    json: (c) => `jsonb("${c}")`,
  };
  const dflt: Record<string, string> = { "''": '.default("")', "'native'": '.default("native")', "'eoa'": '.default("eoa")', "'none'": '.default("none")', false: ".default(false)", "now()": ".defaultNow()", "0": ".default(0)" };
  const out = [
    "// KingsAuth tables, generated by `npx kingsauth generate --orm drizzle`.",
    'import { pgTable, text, boolean, integer, bigint, timestamp, jsonb, index, unique } from "drizzle-orm/pg-core";',
    "",
  ];
  for (const [name, m] of entries()) {
    const v = "auth" + pascal(name);
    const fields = Object.entries(m.fields).map(([fname, fd]) => {
      let s = col[fd.type](fd.column);
      if (fname === "id") s += ".primaryKey()";
      else if (!fd.optional) s += ".notNull()";
      if (isSingleUnique(name, fname)) s += ".unique()";
      const d = defaults[name]?.[fname];
      if (d) s += dflt[d];
      const rel = relations[name]?.find((r) => r.field === fname);
      if (rel) s += `.references(() => auth${pascal(rel.to)}.id, { onDelete: "cascade" })`;
      return `  ${fname}: ${s},`;
    });
    const extras = [
      ...(uniques[name] ?? []).filter((u) => u.length > 1).map((u) => `unique("${m.table}_${u.map((f) => m.fields[f].column).join("_")}_key").on(${u.map((f) => `t.${f}`).join(", ")})`),
      ...(indexes[name] ?? []).map((ix) => `index("${ix.name}").on(${ix.fields.map((f) => `t.${f}`).join(", ")})`),
    ];
    out.push(`export const ${v} = pgTable("${m.table}", {`, ...fields, extras.length ? `}, (t) => [\n  ${extras.join(",\n  ")},\n]);` : "});", "");
  }
  out.push(
    "// Written by `npx kingsauth migrate`. Keep it here so drizzle-kit does not drop it.",
    'export const authMigration = pgTable("kingsauth_migrations", {',
    '  version: text("version").primaryKey(),',
    '  name: text("name").notNull(),',
    '  checksum: text("checksum").notNull(),',
    '  appliedAt: timestamp("applied_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),',
    "});",
    "",
  );
  return out.join("\n");
}

function typeorm(): string {
  const type: Record<Field["type"], string> = { string: "text", boolean: "boolean", integer: "integer", bigint: "bigint", timestamp: "timestamptz", json: "jsonb" };
  const dflt: Record<string, string> = { "''": '""', "'native'": '"native"', "'eoa'": '"eoa"', "'none'": '"none"', false: "false", "now()": '() => "now()"', "0": "0" };
  const out = [
    "// KingsAuth tables, generated by `npx kingsauth generate --orm typeorm`.",
    "// EntitySchema needs no decorators. Add these to your DataSource's entities.",
    'import { EntitySchema } from "typeorm";',
    "",
  ];
  for (const [name, m] of entries()) {
    const v = "Auth" + pascal(name);
    const cols = Object.entries(m.fields).map(([fname, fd]) => {
      const parts = [`type: "${type[fd.type]}"`, `name: "${fd.column}"`];
      if (fname === "id") parts.push("primary: true");
      if (fd.optional) parts.push("nullable: true");
      const d = defaults[name]?.[fname];
      if (d) parts.push(`default: ${dflt[d]}`);
      return `    ${fname}: { ${parts.join(", ")} },`;
    });
    const rels = (relations[name] ?? []).map((r) =>
      `    ${r.to}: { type: "many-to-one", target: "${r.to}", joinColumn: { name: "${m.fields[r.field].column}", foreignKeyConstraintName: "${m.table}_${m.fields[r.field].column}_fkey" }, onDelete: "CASCADE" },`);
    const uq = (uniques[name] ?? []).map((u) => `    { name: "${m.table}_${u.map((f) => m.fields[f].column).join("_")}_key", columns: [${u.map((f) => `"${f}"`).join(", ")}] },`);
    const ix = (indexes[name] ?? []).map((i) => `    { name: "${i.name}", columns: [${i.fields.map((f) => `"${f}"`).join(", ")}] },`);
    out.push(
      `export const ${v} = new EntitySchema<any>({`,
      `  name: "${name}",`,
      `  tableName: "${m.table}",`,
      "  columns: {", ...cols, "  },",
      ...(rels.length ? ["  relations: {", ...rels, "  },"] : []),
      ...(uq.length ? ["  uniques: [", ...uq, "  ],"] : []),
      ...(ix.length ? ["  indices: [", ...ix, "  ],"] : []),
      "});", "",
    );
  }
  out.push(`export const kingsAuthEntities = [${entries().map(([n]) => "Auth" + pascal(n)).join(", ")}];`, "");
  return out.join("\n");
}

function sql(): string {
  return listMigrations().map((m) => `-- ${m.version}_${m.name}.sql\n${m.sql}`).join("\n");
}

export function generateSchema(orm: Orm): string {
  switch (orm) {
    case "prisma": return prisma();
    case "drizzle": return drizzle();
    case "typeorm": return typeorm();
    case "sql": return sql();
  }
}

export async function generateCommand(ctx: Ctx, opts: { orm?: string; out?: string }) {
  const orm = (opts.orm ?? "sql") as Orm;
  if (!orms.includes(orm)) throw new UsageError(`--orm must be one of ${orms.join(", ")}.`);
  const text = generateSchema(orm);
  if (opts.out) {
    const p = resolve(ctx.cwd, opts.out);
    writeFileSync(p, text);
    ctx.out(`Wrote KingsAuth's ${orm} schema to ${opts.out}.`);
  } else {
    ctx.out(text);
  }
  return 0;
}
