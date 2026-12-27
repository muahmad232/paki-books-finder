import { isIP } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadEnv } from "vite";

// Vite publishes every VITE_* value. Only this project's public API origin is allowed.
export function validateDeploymentEnv(env) {
  const unexpected = Object.keys(env).filter(
    (key) => key.startsWith("VITE_") && key !== "VITE_API_BASE_URL",
  );
  if (unexpected.length) {
    throw new Error(
      "Remove unexpected VITE_* variables: this app only uses VITE_API_BASE_URL. Backend credentials belong on Render.",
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
