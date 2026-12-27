import { test } from "node:test";
import assert from "node:assert/strict";
import { validateDeploymentEnv } from "./check-deployment-env.mjs";

test("accepts an HTTPS Render origin, including a trailing slash", () => {
  for (const value of [
    "https://kitabkhoj-api.onrender.com",
    "https://kitabkhoj-api.onrender.com/",
  ]) {
    assert.doesNotThrow(() =>
      validateDeploymentEnv({ VITE_API_BASE_URL: value }),
    );
  }
});

test("rejects missing, local, insecure or malformed deployment origins", () => {
  for (const value of [
    undefined,
    "",
    "/api",
    "http://api.onrender.com",
    "https://localhost",
    "https://127.0.0.1",
    "https://[::1]",
    "https://api.internal",
    "https://api.example.com",
    "https://api.onrender.com/api",
    "https://api.onrender.com?key=test",
    "https://api.onrender.com#fragment",
    "https://user:password@api.onrender.com",
  ]) {
    assert.throws(() => validateDeploymentEnv({ VITE_API_BASE_URL: value }));
  }
});

test("accepts Vercel's automatically injected public framework metadata", () => {
  assert.doesNotThrow(() =>
    validateDeploymentEnv({
      VITE_API_BASE_URL: "https://kitabkhoj-api.onrender.com",
      VITE_VERCEL_ENV: "production",
      VITE_VERCEL_TARGET_ENV: "production",
      VITE_VERCEL_URL: "kitabkhoj.vercel.app",
      VITE_VERCEL_BRANCH_URL: "kitabkhoj-main.vercel.app",
      VITE_VERCEL_PROJECT_PRODUCTION_URL: "kitabkhoj.vercel.app",
      VITE_VERCEL_HASH_SALT: "public-test-salt",
      VITE_VERCEL_GIT_PROVIDER: "github",
      VITE_VERCEL_GIT_REPO_SLUG: "paki-books-finder",
      VITE_VERCEL_GIT_REPO_OWNER: "test-owner",
      VITE_VERCEL_GIT_REPO_ID: "123",
      VITE_VERCEL_GIT_COMMIT_REF: "main",
      VITE_VERCEL_GIT_COMMIT_SHA: "abc123",
      VITE_VERCEL_GIT_COMMIT_MESSAGE: "test deployment",
      VITE_VERCEL_GIT_COMMIT_AUTHOR_LOGIN: "test-author",
      VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME: "Test Author",
      VITE_VERCEL_GIT_PULL_REQUEST_ID: "1",
      VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG: '{"enabled":true}',
      VITE_VERCEL_GIT_PREVIOUS_SHA: "previous-commit",
      VITE_VERCEL_PROJECT_ID: "prj_test",
      VITE_VERCEL_DEPLOYMENT_ID: "dpl_test",
      VITE_VERCEL_FUTURE_METADATA: "new-platform-field",
      VITE_PUBLIC_FEATURE: "enabled",
    }),
  );
});

test("does not allow secret variables disguised as Vercel metadata", () => {
  const secret = "synthetic-private-token";
  assert.throws(
    () =>
      validateDeploymentEnv({
        VITE_API_BASE_URL: "https://kitabkhoj-api.onrender.com",
        VITE_VERCEL_ACCESS_TOKEN: secret,
      }),
    (error) =>
      error.message.includes("VITE_VERCEL_ACCESS_TOKEN") &&
      !error.message.includes(secret),
  );
});

test("blocks accidentally public credentials without logging their values", () => {
  const secret = "synthetic-value-never-print";
  assert.throws(
    () =>
      validateDeploymentEnv({
        VITE_API_BASE_URL: "https://kitabkhoj-api.onrender.com",
        VITE_DATABASE_URL: secret,
      }),
    (error) => !error.message.includes(secret),
  );
  assert.doesNotThrow(() =>
    validateDeploymentEnv({
      VITE_API_BASE_URL: "https://kitabkhoj-api.onrender.com",
      VERCEL: "1",
    }),
  );
});

test("blocks backend credentials under arbitrary public names", () => {
  for (const value of [
    "postgresql://user:synthetic@db.test/postgres",
    "redis://user:synthetic@cache.test:6379",
    "rediss://user:synthetic@cache.test:6379",
    "-----BEGIN PRIVATE KEY-----\nsynthetic",
  ]) {
    assert.throws(
      () =>
        validateDeploymentEnv({
          VITE_API_BASE_URL: "https://kitabkhoj-api.onrender.com",
          VITE_CONNECTION: value,
        }),
      (error) =>
        error.message.includes("VITE_CONNECTION") &&
        !error.message.includes(value),
    );
  }
});
