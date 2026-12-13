// The KingsAuth data model, in one place. The SQL adapters, the migrations
// test and `npx kingsauth generate` all read it, so they cannot drift apart.
//
// Field names are what the engine uses (camelCase). Column names are what
// Postgres stores (snake_case). Times travel through the engine as Unix
// milliseconds and are stored as timestamptz.

export type FieldType = "string" | "boolean" | "integer" | "bigint" | "timestamp" | "json";

export interface Field {
  column: string;
  type: FieldType;
  /** Can be empty (NULL). */
  optional?: boolean;
}

export interface Model {
  table: string;
  fields: Record<string, Field>;
}

const f = (column: string, type: FieldType, optional = false): Field => ({ column, type, optional });

export const schema: Record<string, Model> = {
  user: {
    table: "user",
    fields: {
      id: f("id", "string"),
      email: f("email", "string", true),
      name: f("name", "string"),
      emailVerified: f("email_verified", "boolean"),
      image: f("image", "string", true),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
      role: f("role", "string", true),
      bannedAt: f("banned_at", "timestamp", true),
      banReason: f("ban_reason", "string", true),
      banExpiresAt: f("ban_expires_at", "timestamp", true),
      lastActiveAt: f("last_active_at", "timestamp"),
      inactivityWarnedAt: f("inactivity_warned_at", "timestamp", true),
    },
  },
  account: {
    table: "account",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      providerId: f("provider_id", "string"),
      providerAccountId: f("provider_account_id", "string"),
      passwordHash: f("password_hash", "string", true),
      accessToken: f("access_token", "string", true),
      refreshToken: f("refresh_token", "string", true),
      accessTokenExpiresAt: f("access_token_expires_at", "timestamp", true),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  session: {
    table: "session",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      tokenHash: f("token_hash", "string"),
      userAgent: f("user_agent", "string", true),
      ipAddress: f("ip_address", "string", true),
      createdAt: f("created_at", "timestamp"),
      lastActiveAt: f("last_active_at", "timestamp"),
      expiresAt: f("expires_at", "timestamp"),
      stepUpAt: f("step_up_at", "timestamp", true),
    },
  },
  verification: {
    table: "verification",
    fields: {
      id: f("id", "string"),
      identifier: f("identifier", "string"),
      value: f("value", "string"),
      data: f("data", "json", true),
      attempts: f("attempts", "integer"),
      createdAt: f("created_at", "timestamp"),
      expiresAt: f("expires_at", "timestamp"),
    },
  },
  audit_event: {
    table: "audit_event",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string", true),
      type: f("type", "string"),
      ipAddress: f("ip_address", "string", true),
      metadata: f("metadata", "json", true),
      createdAt: f("created_at", "timestamp"),
    },
  },
  passkey: {
    table: "passkey",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      credentialId: f("credential_id", "string"),
      publicKey: f("public_key", "string"),
      algorithm: f("algorithm", "integer"),
      counter: f("counter", "bigint"),
      transports: f("transports", "string", true),
      name: f("name", "string"),
      aaguid: f("aaguid", "string", true),
      backedUp: f("backed_up", "boolean"),
      createdAt: f("created_at", "timestamp"),
      lastUsedAt: f("last_used_at", "timestamp", true),
    },
  },
  two_factor: {
    table: "two_factor",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      totpSecret: f("totp_secret", "string"),
      totpEnabled: f("totp_enabled", "boolean"),
      totpLastStep: f("totp_last_step", "bigint"),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  backup_code: {
    table: "backup_code",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      codeHash: f("code_hash", "string"),
      createdAt: f("created_at", "timestamp"),
    },
  },
  account_reset: {
    table: "account_reset",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      requestedBy: f("requested_by", "string"),
      reason: f("reason", "string"),
      tokenHash: f("token_hash", "string"),
      executeAt: f("execute_at", "timestamp"),
      createdAt: f("created_at", "timestamp"),
    },
  },
  wallet: {
    table: "wallet",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      chain: f("chain", "string"),
      address: f("address", "string"),
      appShare: f("app_share", "string"),
      backupKind: f("backup_kind", "string"),
      backupBlob: f("backup_blob", "string", true),
      account: f("account", "string"),
      accountAddress: f("account_address", "string", true),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  wallet_tx: {
    table: "wallet_tx",
    fields: {
      id: f("id", "string"),
      walletId: f("wallet_id", "string"),
      userId: f("user_id", "string"),
      chain: f("chain", "string"),
      to: f("to_address", "string"),
      value: f("value_wei", "string"),
      nonce: f("nonce", "bigint"),
      status: f("status", "string"),
      hash: f("hash", "string", true),
      kind: f("kind", "string"),
      asset: f("asset", "string", true),
      method: f("method", "string", true),
      userOpHash: f("user_op_hash", "string", true),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  wallet_session: {
    table: "wallet_session",
    fields: {
      id: f("id", "string"),
      walletId: f("wallet_id", "string"),
      userId: f("user_id", "string"),
      chain: f("chain", "string"),
      delegate: f("delegate", "string"),
      asset: f("asset", "string"),
      limitAmount: f("limit_amount", "string"),
      resetMinutes: f("reset_minutes", "integer"),
      sealedKey: f("sealed_key", "string", true),
      status: f("status", "string"),
      removal: f("removal", "string"),
      removalTx: f("removal_tx", "string", true),
      expiresAt: f("expires_at", "timestamp"),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  wallet_entitlement: {
    table: "wallet_entitlement",
    fields: {
      id: f("id", "string"),
      token: f("token", "string"),
      fetchedAt: f("fetched_at", "timestamp"),
    },
  },
  wallet_usage: {
    table: "wallet_usage",
    fields: {
      id: f("id", "string"),
      kind: f("kind", "string"),
      at: f("at", "timestamp"),
    },
  },
  wallet_run: {
    table: "wallet_run",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      sessionId: f("session_id", "string"),
      chain: f("chain", "string"),
      kind: f("kind", "string"),
      version: f("version", "integer"),
      state: f("state", "string"),
      txId: f("tx_id", "string", true),
      expiresAt: f("expires_at", "timestamp"),
      createdAt: f("created_at", "timestamp"),
    },
  },
  organization: {
    table: "organization",
    fields: {
      id: f("id", "string"),
      name: f("name", "string"),
      slug: f("slug", "string", true),
      createdBy: f("created_by", "string"),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  org_unit: {
    table: "org_unit",
    fields: {
      id: f("id", "string"),
      orgId: f("org_id", "string"),
      parentId: f("parent_id", "string", true),
      name: f("name", "string"),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  org_member: {
    table: "org_member",
    fields: {
      id: f("id", "string"),
      orgId: f("org_id", "string"),
      userId: f("user_id", "string"),
      unitId: f("unit_id", "string"),
      role: f("role", "string"),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  org_invitation: {
    table: "org_invitation",
    fields: {
      id: f("id", "string"),
      orgId: f("org_id", "string"),
      unitId: f("unit_id", "string"),
      email: f("email", "string"),
      role: f("role", "string"),
      tokenHash: f("token_hash", "string"),
      invitedBy: f("invited_by", "string"),
      expiresAt: f("expires_at", "timestamp"),
      createdAt: f("created_at", "timestamp"),
    },
  },
  api_key: {
    table: "api_key",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      orgId: f("org_id", "string"),
      name: f("name", "string"),
      prefix: f("prefix", "string"),
      keyHash: f("key_hash", "string"),
      permissions: f("permissions", "string"),
      createdBy: f("created_by", "string"),
      expiresAt: f("expires_at", "timestamp", true),
      lastUsedAt: f("last_used_at", "timestamp", true),
      revokedAt: f("revoked_at", "timestamp", true),
      createdAt: f("created_at", "timestamp"),
    },
  },
  scim_token: {
    table: "scim_token",
    fields: {
      id: f("id", "string"),
      orgId: f("org_id", "string"),
      name: f("name", "string"),
      prefix: f("prefix", "string"),
      tokenHash: f("token_hash", "string"),
      createdBy: f("created_by", "string"),
      createdAt: f("created_at", "timestamp"),
      lastUsedAt: f("last_used_at", "timestamp", true),
      revokedAt: f("revoked_at", "timestamp", true),
    },
  },
  scim_link: {
    table: "scim_link",
    fields: {
      id: f("id", "string"),
      orgId: f("org_id", "string"),
      kind: f("kind", "string"),
      resourceId: f("resource_id", "string"),
      externalId: f("external_id", "string"),
      active: f("active", "boolean"),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  oidc_token: {
    table: "oidc_token",
    fields: {
      id: f("id", "string"),
      tokenHash: f("token_hash", "string"),
      userId: f("user_id", "string"),
      clientId: f("client_id", "string"),
      scope: f("scope", "string"),
      createdAt: f("created_at", "timestamp"),
      expiresAt: f("expires_at", "timestamp"),
    },
  },
  oidc_consent: {
    table: "oidc_consent",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      clientId: f("client_id", "string"),
      scope: f("scope", "string"),
      createdAt: f("created_at", "timestamp"),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  log_outbox: {
    table: "log_outbox",
    fields: {
      id: f("id", "string"),
      payload: f("payload", "string"),
      createdAt: f("created_at", "timestamp"),
    },
  },
  log_drain: {
    table: "log_drain",
    fields: {
      id: f("id", "string"),
      attempts: f("attempts", "integer"),
      nextAt: f("next_at", "timestamp", true),
      lastError: f("last_error", "string"),
      lastSuccessAt: f("last_success_at", "timestamp", true),
      updatedAt: f("updated_at", "timestamp"),
    },
  },
  sentinel_hit: {
    table: "sentinel_hit",
    fields: {
      id: f("id", "string"),
      key: f("key", "string"),
      subject: f("subject", "string"),
      at: f("at", "timestamp"),
      expiresAt: f("expires_at", "timestamp"),
    },
  },
  sentinel_block: {
    table: "sentinel_block",
    fields: {
      id: f("id", "string"),
      action: f("action", "string"),
      createdAt: f("created_at", "timestamp"),
      expiresAt: f("expires_at", "timestamp"),
    },
  },
  sentinel_state: {
    table: "sentinel_state",
    fields: {
      id: f("id", "string"),
      ua: f("ua", "string"),
      geo: f("geo", "string", true),
      flagged: f("flagged", "boolean"),
      reasons: f("reasons", "string"),
      at: f("at", "timestamp"),
      expiresAt: f("expires_at", "timestamp"),
    },
  },
  deletion_request: {
    table: "deletion_request",
    fields: {
      id: f("id", "string"),
      createdAt: f("created_at", "timestamp"),
      deleteAt: f("delete_at", "timestamp"),
    },
  },
  consent: {
    table: "consent",
    fields: {
      id: f("id", "string"),
      userId: f("user_id", "string"),
      purpose: f("purpose", "string"),
      granted: f("granted", "boolean"),
      version: f("version", "string"),
      createdAt: f("created_at", "timestamp"),
    },
  },
  rate_limit: {
    table: "rate_limit",
    fields: {
      id: f("id", "string"),
      count: f("count", "integer"),
      expiresAt: f("expires_at", "timestamp"),
    },
  },
};

export function modelOf(name: string): Model {
  const m = Object.hasOwn(schema, name) ? schema[name] : undefined;
  if (!m) throw new Error(`kingsauth: unknown model "${name}"`);
  return m;
}

export function fieldOf(model: Model, name: string): Field {
  const fd = Object.hasOwn(model.fields, name) ? model.fields[name] : undefined;
  if (!fd) throw new Error(`kingsauth: unknown field "${name}" on ${model.table}`);
  return fd;
}
