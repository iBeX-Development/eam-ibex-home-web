import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const adminUsers = sqliteTable(
  "admin_users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    passwordSalt: text("password_salt").notNull(),
    role: text("role").notNull().default("editor"),
    permissionsJson: text("permissions_json")
      .notNull()
      .default(
        '["pricing.manage","partners.manage","people.manage","knowledge.manage","media.upload"]',
      ),
    status: text("status").notNull().default("active"),
    lastAccess: text("last_access"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("admin_users_status_idx").on(table.status)],
);

export const adminSessions = sqliteTable(
  "admin_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("admin_sessions_user_idx").on(table.userId),
    index("admin_sessions_expiry_idx").on(table.expiresAt),
  ],
);

export const adminLoginAttempts = sqliteTable(
  "admin_login_attempts",
  {
    attemptKey: text("attempt_key").primaryKey(),
    attemptCount: integer("attempt_count").notNull().default(0),
    firstAttemptAt: text("first_attempt_at").notNull(),
    lockedUntil: text("locked_until"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("admin_login_attempts_updated_idx").on(table.updatedAt)],
);

export const siteContent = sqliteTable("site_content", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
});

export const mediaAssets = sqliteTable(
  "media_assets",
  {
    id: text("id").primaryKey(),
    objectKey: text("object_key").notNull().unique(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdBy: text("created_by"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("media_assets_created_idx").on(table.createdAt)],
);

export const aiMonthlyUsage = sqliteTable(
  "ai_monthly_usage",
  {
    tenantId: text("tenant_id").notNull(),
    monthKey: text("month_key").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.monthKey] }),
    index("ai_monthly_usage_lookup_idx").on(table.tenantId, table.monthKey),
  ],
);

export const aiAuditEvents = sqliteTable(
  "ai_audit_events",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    userId: text("user_id").notNull(),
    eventType: text("event_type").notNull(),
    model: text("model"),
    tool: text("tool"),
    status: text("status").notNull(),
    metadataJson: text("metadata_json").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("ai_audit_tenant_created_idx").on(table.tenantId, table.createdAt),
  ],
);

export const aiRateLimits = sqliteTable(
  "ai_rate_limits",
  {
    subjectHash: text("subject_hash").notNull(),
    scope: text("scope").notNull(),
    windowKey: text("window_key").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subjectHash, table.scope, table.windowKey] }),
    index("ai_rate_limits_window_idx").on(table.scope, table.windowKey),
  ],
);

export const aiApprovals = sqliteTable(
  "ai_approvals",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    actionType: text("action_type").notNull(),
    requestedBy: text("requested_by").notNull(),
    status: text("status").notNull().default("pending"),
    reason: text("reason").notNull(),
    createdAt: text("created_at").notNull(),
    decidedAt: text("decided_at"),
  },
  (table) => [
    index("ai_approvals_tenant_status_idx").on(table.tenantId, table.status),
  ],
);

// iBeX Home customer/marketing AI data is deliberately isolated from the
// industrial Hybrid/System AI tables above. Usage controls remain pseudonymous;
// authenticated chat history is stored separately and owned by the site user.
export const customerAiConsents = sqliteTable(
  "customer_ai_consents",
  {
    subjectHash: text("subject_hash").notNull(),
    consentType: text("consent_type").notNull(),
    policyVersion: text("policy_version").notNull(),
    status: text("status").notNull(),
    source: text("source").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subjectHash, table.consentType] }),
    index("customer_ai_consents_status_idx").on(table.status, table.updatedAt),
  ],
);

export const customerAiRateLimits = sqliteTable(
  "customer_ai_rate_limits",
  {
    subjectHash: text("subject_hash").notNull(),
    scope: text("scope").notNull(),
    windowKey: text("window_key").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subjectHash, table.scope, table.windowKey] }),
    index("customer_ai_rate_limits_window_idx").on(
      table.scope,
      table.windowKey,
    ),
  ],
);

export const customerAiMonthlyUsage = sqliteTable(
  "customer_ai_monthly_usage",
  {
    subjectHash: text("subject_hash").notNull(),
    monthKey: text("month_key").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    estimatedCostUsd: real("estimated_cost_usd").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subjectHash, table.monthKey] }),
    index("customer_ai_monthly_usage_month_idx").on(table.monthKey),
  ],
);

export const customerAiAuditEvents = sqliteTable(
  "customer_ai_audit_events",
  {
    id: text("id").primaryKey(),
    subjectHash: text("subject_hash").notNull(),
    channel: text("channel").notNull(),
    eventType: text("event_type").notNull(),
    model: text("model"),
    status: text("status").notNull(),
    metadataJson: text("metadata_json").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("customer_ai_audit_subject_created_idx").on(
      table.subjectHash,
      table.createdAt,
    ),
    index("customer_ai_audit_channel_created_idx").on(
      table.channel,
      table.createdAt,
    ),
  ],
);

export const customerAiMessages = sqliteTable(
  "customer_ai_messages",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    requestId: text("request_id").notNull(),
    messageOrder: integer("message_order").notNull(),
    role: text("role").notNull(),
    content: text("content").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("customer_ai_messages_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
    uniqueIndex("customer_ai_messages_request_order_unique").on(
      table.requestId,
      table.messageOrder,
    ),
  ],
);

// Administrator-only Marketing AI uses its own namespace and OpenAI project.
// It never shares usage, rate-limit or audit rows with Home AI or System AI.
export const marketingAiRateLimits = sqliteTable(
  "marketing_ai_rate_limits",
  {
    subjectHash: text("subject_hash").notNull(),
    scope: text("scope").notNull(),
    windowKey: text("window_key").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subjectHash, table.scope, table.windowKey] }),
    index("marketing_ai_rate_limits_window_idx").on(
      table.scope,
      table.windowKey,
    ),
  ],
);

export const marketingAiMonthlyUsage = sqliteTable(
  "marketing_ai_monthly_usage",
  {
    subjectHash: text("subject_hash").notNull(),
    monthKey: text("month_key").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    estimatedCostUsd: real("estimated_cost_usd").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.subjectHash, table.monthKey] }),
    index("marketing_ai_monthly_usage_month_idx").on(table.monthKey),
  ],
);

export const marketingAiBudgetReservations = sqliteTable(
  "marketing_ai_budget_reservations",
  {
    id: text("id").primaryKey(),
    subjectHash: text("subject_hash").notNull(),
    monthKey: text("month_key").notNull(),
    amountUsd: real("amount_usd").notNull(),
    actualCostUsd: real("actual_cost_usd"),
    status: text("status").notNull().default("pending"),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("marketing_ai_budget_reservations_month_status_idx").on(
      table.monthKey,
      table.status,
      table.expiresAt,
    ),
    index("marketing_ai_budget_reservations_subject_idx").on(
      table.subjectHash,
      table.createdAt,
    ),
  ],
);

export const marketingAiAuditEvents = sqliteTable(
  "marketing_ai_audit_events",
  {
    id: text("id").primaryKey(),
    adminId: text("admin_id").notNull(),
    eventType: text("event_type").notNull(),
    model: text("model"),
    status: text("status").notNull(),
    metadataJson: text("metadata_json").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("marketing_ai_audit_created_idx").on(table.createdAt)],
);

export const marketingAiDrafts = sqliteTable(
  "marketing_ai_drafts",
  {
    id: text("id").primaryKey(), adminId: text("admin_id").notNull(), title: text("title").notNull(), taskType: text("task_type").notNull(),
    promptProfile: text("prompt_profile").notNull(), promptVersion: text("prompt_version").notNull(), model: text("model").notNull(), content: text("content").notNull(),
    missingInputsJson: text("missing_inputs_json").notNull().default("[]"), status: text("status").notNull().default("draft"), revision: integer("revision").notNull().default(1),
    estimatedCostUsd: real("estimated_cost_usd").notNull().default(0), submittedAt: text("submitted_at"), decidedBy: text("decided_by"), decidedAt: text("decided_at"),
    decisionNote: text("decision_note"), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
  },
  table => [index("marketing_ai_drafts_status_updated_idx").on(table.status, table.updatedAt), index("marketing_ai_drafts_admin_updated_idx").on(table.adminId, table.updatedAt)],
);

// Marketing administration records share one governed envelope while keeping
// their domain payloads isolated and versioned. This supports knowledge,
// leads, content, campaigns, channel readiness and automation without allowing
// any of those records to execute an outbound action.
export const marketingAiRecords = sqliteTable(
  "marketing_ai_records",
  {
    id: text("id").primaryKey(),
    domain: text("domain").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    status: text("status").notNull().default("draft"),
    dataJson: text("data_json").notNull().default("{}"),
    revision: integer("revision").notNull().default(1),
    ownerId: text("owner_id").notNull(),
    approvedBy: text("approved_by"),
    approvedAt: text("approved_at"),
    publishedAt: text("published_at"),
    archivedAt: text("archived_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("marketing_ai_records_domain_status_idx").on(table.domain, table.status, table.updatedAt),
    index("marketing_ai_records_owner_updated_idx").on(table.ownerId, table.updatedAt),
  ],
);

export const marketingAiRevisions = sqliteTable(
  "marketing_ai_revisions",
  {
    id: text("id").primaryKey(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    revision: integer("revision").notNull(),
    changeType: text("change_type").notNull(),
    snapshotJson: text("snapshot_json").notNull(),
    changedBy: text("changed_by").notNull(),
    note: text("note"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("marketing_ai_revisions_entity_revision_unique").on(table.entityType, table.entityId, table.revision),
    index("marketing_ai_revisions_entity_created_idx").on(table.entityType, table.entityId, table.createdAt),
  ],
);

// Public website accounts are intentionally separate from both admin_users
// and the tenant users of the core iBeX product.
export const siteUsers = sqliteTable(
  "site_users",
  {
    id: text("id").primaryKey(),
    fullName: text("full_name").notNull(),
    email: text("email").notNull().unique(),
    phoneCountryIso: text("phone_country_iso").notNull(),
    phoneCallingCode: text("phone_calling_code").notNull(),
    phoneE164: text("phone_e164").notNull(),
    passwordHash: text("password_hash").notNull(),
    passwordSalt: text("password_salt").notNull(),
    accountStatus: text("account_status").notNull().default("pending"),
    emailStatus: text("email_status").notNull().default("unverified"),
    emailVerifiedAt: text("email_verified_at"),
    phoneStatus: text("phone_status").notNull().default("unverified"),
    phoneVerifiedAt: text("phone_verified_at"),
    // These flags are a snapshot of the system-wide policy at registration.
    // They are not user-configurable overrides.
    emailVerificationRequired: integer("email_verification_required", {
      mode: "boolean",
    })
      .notNull()
      .default(true),
    phoneVerificationRequired: integer("phone_verification_required", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    locale: text("locale").notNull().default("mn"),
    termsVersion: text("terms_version").notNull(),
    privacyVersion: text("privacy_version").notNull(),
    termsAcceptedAt: text("terms_accepted_at").notNull(),
    privacyAcceptedAt: text("privacy_accepted_at").notNull(),
    marketingEmailOptIn: integer("marketing_email_opt_in", { mode: "boolean" })
      .notNull()
      .default(false),
    marketingSmsOptIn: integer("marketing_sms_opt_in", { mode: "boolean" })
      .notNull()
      .default(false),
    securitySmsEnabled: integer("security_sms_enabled", { mode: "boolean" })
      .notNull()
      .default(true),
    lastLoginAt: text("last_login_at"),
    lockedUntil: text("locked_until"),
    deletionRequestedAt: text("deletion_requested_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("site_users_status_idx").on(table.accountStatus),
    index("site_users_created_idx").on(table.createdAt),
    uniqueIndex("site_users_verified_phone_unique")
      .on(table.phoneE164)
      .where(sql`${table.phoneStatus} = 'verified'`),
  ],
);

// Profile photos are private Home Web account data. They intentionally use a
// separate table and private delivery route rather than the public site media
// library, and are never included in eAM provisioning payloads.
export const siteUserProfileImages = sqliteTable(
  "site_user_profile_images",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().unique(),
    objectKey: text("object_key").notNull().unique(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("site_user_profile_images_updated_idx").on(table.updatedAt),
  ],
);

export const siteUserSessions = sqliteTable(
  "site_user_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    status: text("status").notNull().default("active"),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("site_user_sessions_user_idx").on(table.userId),
    index("site_user_sessions_expiry_idx").on(table.expiresAt),
  ],
);

export const siteUserTokens = sqliteTable(
  "site_user_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    purpose: text("purpose").notNull(),
    emailValue: text("email_value"),
    tokenHash: text("token_hash").notNull().unique(),
    status: text("status").notNull().default("pending"),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("site_user_tokens_user_purpose_idx").on(
      table.userId,
      table.purpose,
      table.status,
    ),
    index("site_user_tokens_expiry_idx").on(table.expiresAt),
  ],
);

export const siteUserLoginAttempts = sqliteTable(
  "site_user_login_attempts",
  {
    attemptKey: text("attempt_key").primaryKey(),
    attemptCount: integer("attempt_count").notNull().default(0),
    firstAttemptAt: text("first_attempt_at").notNull(),
    lockedUntil: text("locked_until"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("site_user_login_attempts_updated_idx").on(table.updatedAt),
  ],
);

export const siteUserConsents = sqliteTable(
  "site_user_consents",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    consentType: text("consent_type").notNull(),
    policyVersion: text("policy_version").notNull(),
    status: text("status").notNull(),
    source: text("source").notNull().default("registration"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("site_user_consents_user_type_idx").on(
      table.userId,
      table.consentType,
      table.createdAt,
    ),
  ],
);

export const authDeliveryEvents = sqliteTable(
  "auth_delivery_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id"),
    channel: text("channel").notNull(),
    template: text("template").notNull(),
    recipientMasked: text("recipient_masked").notNull(),
    provider: text("provider").notNull().default("unconfigured"),
    providerMessageId: text("provider_message_id"),
    status: text("status").notNull().default("queued"),
    errorCode: text("error_code"),
    attemptCount: integer("attempt_count").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("auth_delivery_events_user_status_idx").on(
      table.userId,
      table.status,
    ),
    index("auth_delivery_events_created_idx").on(table.createdAt),
  ],
);

// Reserved for the approved future SMS verification flow. No SMS is sent in v1.0.
export const siteUserSmsVerifications = sqliteTable(
  "site_user_sms_verifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    phoneE164: text("phone_e164").notNull(),
    codeHash: text("code_hash").notNull(),
    status: text("status").notNull().default("queued"),
    attemptCount: integer("attempt_count").notNull().default(0),
    expiresAt: text("expires_at").notNull(),
    resendAvailableAt: text("resend_available_at").notNull(),
    createdAt: text("created_at").notNull(),
    verifiedAt: text("verified_at"),
  },
  (table) => [
    index("site_user_sms_user_status_idx").on(table.userId, table.status),
  ],
);

export const siteUserAccessRequests = sqliteTable(
  "site_user_access_requests",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    organizationName: text("organization_name"),
    status: text("status").notNull().default("draft"),
    adminNote: text("admin_note"),
    submittedAt: text("submitted_at"),
    decidedAt: text("decided_at"),
    provisionedAt: text("provisioned_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("site_user_access_requests_user_status_idx").on(
      table.userId,
      table.status,
    ),
  ],
);

// Home Web is the commercial source of truth. These records deliberately do
// not belong to the core eAM tenant database: the core product receives only
// the confirmed provisioning payload it needs to open an operational tenant.
export const siteUserSubscriptions = sqliteTable(
  "site_user_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    organizationName: text("organization_name").notNull(),
    planId: text("plan_id").notNull(),
    planName: text("plan_name").notNull(),
    planSnapshotJson: text("plan_snapshot_json").notNull(),
    durationMonths: integer("duration_months").notNull(),
    baseAmountMnt: integer("base_amount_mnt"),
    discountAmountMnt: integer("discount_amount_mnt").notNull().default(0),
    finalAmountMnt: integer("final_amount_mnt"),
    promotionSnapshotJson: text("promotion_snapshot_json"),
    paymentStatus: text("payment_status").notNull().default("pending"),
    paymentConfirmationKey: text("payment_confirmation_key"),
    subscriptionStatus: text("subscription_status")
      .notNull()
      .default("payment_pending"),
    startsAt: text("starts_at"),
    endsAt: text("ends_at"),
    coreTenantId: text("core_tenant_id"),
    coreTenantAdminId: text("core_tenant_admin_id"),
    coreWorkspaceUrl: text("core_workspace_url"),
    provisioningStatus: text("provisioning_status")
      .notNull()
      .default("not_requested"),
    lastProvisioningAttemptAt: text("last_provisioning_attempt_at"),
    provisionedAt: text("provisioned_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("site_user_subscriptions_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
    index("site_user_subscriptions_status_idx").on(
      table.subscriptionStatus,
      table.provisioningStatus,
    ),
    index("site_user_subscriptions_end_idx").on(table.endsAt),
    uniqueIndex("site_user_subscriptions_payment_confirmation_unique").on(
      table.paymentConfirmationKey,
    ),
  ],
);

export const siteUserSubscriptionEvents = sqliteTable(
  "site_user_subscription_events",
  {
    id: text("id").primaryKey(),
    subscriptionId: text("subscription_id").notNull(),
    idempotencyKey: text("idempotency_key"),
    userId: text("user_id").notNull(),
    eventType: text("event_type").notNull(),
    actorType: text("actor_type").notNull(),
    actorId: text("actor_id"),
    payloadJson: text("payload_json").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("site_user_subscription_events_subscription_idx").on(
      table.subscriptionId,
      table.createdAt,
    ),
    index("site_user_subscription_events_user_idx").on(
      table.userId,
      table.createdAt,
    ),
    uniqueIndex("site_user_subscription_events_idempotency_unique").on(
      table.idempotencyKey,
    ),
  ],
);

export const siteUserProvisioningOutbox = sqliteTable(
  "site_user_provisioning_outbox",
  {
    id: text("id").primaryKey(),
    subscriptionId: text("subscription_id").notNull(),
    idempotencyKey: text("idempotency_key"),
    status: text("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    payloadJson: text("payload_json").notNull(),
    responseJson: text("response_json"),
    lastAttemptAt: text("last_attempt_at"),
    deliveredAt: text("delivered_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("site_user_provisioning_outbox_subscription_idx").on(
      table.subscriptionId,
      table.createdAt,
    ),
    index("site_user_provisioning_outbox_status_idx").on(
      table.status,
      table.updatedAt,
    ),
    uniqueIndex("site_user_provisioning_outbox_idempotency_unique").on(
      table.idempotencyKey,
    ),
  ],
);

// IoT registrations are namespaced by the authenticated Vibration workspace.
export const vibrationIotDevices = sqliteTable("vibration_iot_devices", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  deviceId: text("device_id").notNull(),
  gatewayId: text("gateway_id").notNull(),
  config: text("config").notNull(),
  tokenHash: text("token_hash"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, t => [
  uniqueIndex("viot_workspace_device").on(t.workspaceId,t.deviceId),
  uniqueIndex("viot_token").on(t.tokenHash),
]);

export const vibrationIotPoints = sqliteTable("vibration_iot_points", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  equipmentId: text("equipment_id").notNull(),
  pointId: text("point_id").notNull(),
  binding: text("binding").notNull(),
  createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("viot_point_binding").on(t.workspaceId, t.pointId)]);

export const vibrationIotPackets = sqliteTable("vibration_iot_packets", {
  id: text("id").primaryKey(),
  device: text("device").notNull(),
  messageId: text("message_id").notNull(),
  captured: text("captured").notNull(),
  received: text("received").notNull(),
  kind: text("kind").notNull(),
  fingerprint: text("fingerprint").notNull(),
  body: text("body").notNull(),
  rawKey: text("raw_key"),
  alert: text("alert"),
  acknowledged: text("acknowledged"),
  inputState: text("input_state"),
  streamClass: text("stream_class"),
  sequence: real("seq_no"),
  sessionRef: text("session_ref"),
  gapAfter: real("gap_after"),
}, t => [
  uniqueIndex("viot_device_message").on(t.device,t.messageId),
  index("viot_order").on(t.device,t.captured,t.id),
  index("viot_sequence").on(t.device, t.sessionRef, t.sequence),
  index("viot_inputs").on(t.device, t.kind, t.received, t.id),
  index("viot_received").on(t.device,t.received),
]);

export const vibrationIotLog = sqliteTable("vibration_iot_log", {
  id: text("id").primaryKey(),
  device: text("device").notNull(),
  action: text("action").notNull(),
  at: text("at").notNull(),
  detail: text("detail").notNull(),
}, t => [index("viot_log_time").on(t.device,t.at)]);

export const vibrationStandardReviews = sqliteTable("vibration_standard_reviews", {
  id: text("id").primaryKey(),
  author: text("author").notNull(),
  reviewer: text("reviewer").notNull(),
  packet: text("packet").notNull(),
  status: text("status").notNull(),
  note: text("note").notNull(),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
}, t => [
  index("vstd_inbox").on(t.reviewer, t.status, t.createdAt),
  index("vstd_author").on(t.author, t.status, t.createdAt),
]);
