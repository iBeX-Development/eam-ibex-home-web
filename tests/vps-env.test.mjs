import assert from "node:assert/strict";
import test from "node:test";
import { isRetiredAiSetting, validateVpsEnvironment } from "../scripts/vps-env.mjs";

const valid = {
  NODE_ENV: "production",
  IBEX_RUNTIME: "node",
  VINEXT_TRUST_PROXY: "1",
  VINEXT_TRUSTED_HOSTS: "home.ibex.mn",
  DATABASE_URL: "postgresql://ibex:strong-password@postgres:5432/ibex",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "ibex-media",
  S3_ACCESS_KEY_ID: "ibex-access",
  S3_SECRET_ACCESS_KEY: "a-long-random-storage-secret",
};

test("VPS production environment requires infrastructure and proxy trust", () => {
  assert.deepEqual(validateVpsEnvironment(valid), { bypassed: false });
  assert.throws(
    () => validateVpsEnvironment({ ...valid, DATABASE_URL: "" }),
    /DATABASE_URL/,
  );
  assert.throws(
    () => validateVpsEnvironment({ ...valid, VINEXT_TRUST_PROXY: "0" }),
    /VINEXT_TRUST_PROXY/,
  );
});

test("VPS environment rejects placeholder and partial channel secrets", () => {
  assert.throws(
    () => validateVpsEnvironment({ ...valid, S3_SECRET_ACCESS_KEY: "replace-me" }),
    /placeholder/,
  );
  assert.throws(
    () => validateVpsEnvironment({ ...valid, TURNSTILE_SITE_KEY: "site-only" }),
    /must be configured together/,
  );
});

test("VPS filters retired AI settings and keeps application infrastructure settings", () => {
  for (const setting of [
    "OPENAI_HOME_API_KEY", "OPENAI_MARKETING_API_KEY", "OPENAI_INTELLIGENT_API_KEY",
    "HOME_AI_ID_HASH_SALT", "CUSTOMER_AI_FAST_MODEL", "MARKETING_AI_MONTHLY_BUDGET_USD",
    "INTELLIGENT_AI_MODEL", "AGENTIC_TENANT_ID", "ENABLE_AGENTIC_SHADOW",
  ]) assert.equal(isRetiredAiSetting(setting), true, setting);
  for (const setting of [
    "DIRECTUS_ADMIN_ROLE_NAMES", "DIRECTUS_URL", "DATABASE_URL", "S3_BUCKET",
    "TURNSTILE_SECRET_KEY", "RESEND_API_KEY", "SMS_PROVIDER_TOKEN", "VINEXT_TRUSTED_HOSTS",
  ]) assert.equal(isRetiredAiSetting(setting), false, setting);
  assert.deepEqual(validateVpsEnvironment(valid), { bypassed: false });
});

test("unconfigured startup bypass is limited to non-production smoke tests", () => {
  assert.deepEqual(
    validateVpsEnvironment({ IBEX_ALLOW_UNCONFIGURED_STARTUP: "1", NODE_ENV: "test" }),
    { bypassed: true },
  );
  assert.throws(
    () => validateVpsEnvironment({ IBEX_ALLOW_UNCONFIGURED_STARTUP: "1", NODE_ENV: "production" }),
    /DATABASE_URL/,
  );
});
