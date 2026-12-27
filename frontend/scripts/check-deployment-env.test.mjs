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
