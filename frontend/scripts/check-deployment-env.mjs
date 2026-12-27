import { isIP } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadEnv } from "vite";

// Vercel injects these documented public framework variables into Vite builds.
// Keep an explicit list: a broad VITE_VERCEL_* exception could expose credentials.
const publicDeploymentVariables = new Set([
  "VITE_API_BASE_URL",
  ...[
    "ENV",
    "TARGET_ENV",
    "URL",
    "BRANCH_URL",
    "PROJECT_PRODUCTION_URL",
    "HASH_SALT",
    "GIT_PROVIDER",
    "GIT_REPO_SLUG",
    "GIT_REPO_OWNER",
    "GIT_REPO_ID",
    "GIT_COMMIT_REF",
    "GIT_COMMIT_SHA",
    "GIT_COMMIT_MESSAGE",
    "GIT_COMMIT_AUTHOR_LOGIN",
    "GIT_COMMIT_AUTHOR_NAME",
    "GIT_PULL_REQUEST_ID",
  ].map((name) => `VITE_VERCEL_${name}`),
]);

// Vite publishes VITE_* values. Allow only the API origin and public metadata.
export function validateDeploymentEnv(env) {
  const unexpected = Object.keys(env).filter(
    (key) => key.startsWith("VITE_") && !publicDeploymentVariables.has(key),
  );
  if (unexpected.length) {
    throw new Error(
      `Remove unexpected public variables: ${unexpected.join(", ")}. Only VITE_API_BASE_URL and documented Vercel metadata are allowed. Backend credentials belong on Render.`,
    );
  }
  let url;
  try {
    url = new URL(env.VITE_API_BASE_URL);
  } catch {
    throw new Error(
      "Set VITE_API_BASE_URL to the public HTTPS Render origin before deploying.",
    );
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    !host.includes(".") ||
    isIP(host.replace(/^\[|\]$/g, "")) ||
    /(^|\.)(localhost|local|internal|test|invalid|example)$/.test(host) ||
    /(^|\.)example\.(com|org|net)$/.test(host)
  ) {
    throw new Error(
      "VITE_API_BASE_URL must be a public HTTPS origin without credentials, /api, query parameters or a fragment.",
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    validateDeploymentEnv(loadEnv("production", process.cwd(), "VITE_"));
    console.log(
      "Deployment environment checked: public API origin configured.",
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
