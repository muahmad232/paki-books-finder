import { isIP } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadEnv } from "vite";

// Hosting providers can add public metadata at any time. Do not enumerate it.
// Catch common accidental secret exposure without blocking new platform fields.
const credentialName =
  /(?:^|_)(?:SECRET|PASSWORD|TOKEN|API_KEY|PRIVATE_KEY|DATABASE_URL|REDIS_URL|SERVICE_ROLE(?:_KEY)?)(?:_|$)/i;
const credentialValue =
  /^(?:postgres(?:ql)?|rediss?):\/\/|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i;

export function validateDeploymentEnv(env) {
  const exposedCredentials = Object.keys(env).filter(
    (key) =>
      key.startsWith("VITE_") &&
      (credentialName.test(key) ||
        credentialValue.test(String(env[key] ?? ""))),
  );
  if (exposedCredentials.length) {
    throw new Error(
      `Remove exposed credentials from frontend variables: ${exposedCredentials.join(", ")}. VITE_* values are public; backend credentials belong on Render.`,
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
