import { pathToFileURL } from "node:url";

export function deploymentConfig(env) {
  if (!env.COOLIFY_WEBHOOK || !env.COOLIFY_TOKEN) {
    if (env.DEPLOY_ENV === "demo" && !env.COOLIFY_WEBHOOK && !env.COOLIFY_TOKEN) return null;
    throw new Error("Set both COOLIFY_WEBHOOK and COOLIFY_TOKEN.");
  }
  if (!/^[0-9a-f]{40}$/.test(env.IMAGE_TAG ?? ""))
    throw new Error("IMAGE_TAG must be a full commit SHA.");
  const url = new URL(env.COOLIFY_WEBHOOK);
  const uuid = url.searchParams.get("uuid");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/api/v1/deploy" ||
    !/^[a-zA-Z0-9_-]+$/.test(uuid ?? "") ||
    url.searchParams.getAll("uuid").length !== 1 ||
    [...url.searchParams.keys()].some((key) => !["uuid", "force"].includes(key))
  )
    throw new Error("Use an HTTPS application deploy webhook with one uuid.");
  return {
    base: `${url.origin}/api/v1`,
    uuid,
    token: env.COOLIFY_TOKEN,
    sha: env.IMAGE_TAG,
  };
}

export async function deploy(config, options = {}) {
  const request = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const deadline = now() + (options.timeoutMs ?? 20 * 60 * 1000);
  async function api(path, method = "GET", body) {
    const remaining = deadline - now();
    if (remaining <= 0) throw new Error("Coolify deployment timed out.");
    const response = await request(`${config.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(Math.min(remaining, 30000)),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    // Error bodies and environment responses may contain credentials. Never print them.
    if (!response.ok) throw new Error(`Coolify ${method} failed: HTTP ${response.status}`);
    return response.json();
  }
  await api(`/applications/${config.uuid}/envs/bulk`, "PATCH", {
    data: [
      {
        key: "IMAGE_TAG",
        value: config.sha,
        is_preview: false,
        is_literal: true,
      },
    ],
  });
  const result = await api("/deploy", "POST", { uuid: config.uuid, force: false });
  const deployments = result.deployments;
  if (
    !Array.isArray(deployments) ||
    deployments.length !== 1 ||
    deployments[0].resource_uuid !== config.uuid ||
    !/^[a-zA-Z0-9_-]+$/.test(deployments[0].deployment_uuid ?? "")
  )
    throw new Error("Coolify did not return one matching deployment UUID.");
  const id = deployments[0].deployment_uuid;
  while (true) {
    const { status } = await api(`/deployments/${id}`);
    if (status === "finished") return id;
    if (!["queued", "in_progress"].includes(status))
      throw new Error("Coolify deployment failed or ended without success; inspect its dashboard.");
    if (now() >= deadline) throw new Error("Coolify deployment timed out.");
    await sleep(Math.min(10000, deadline - now()));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = deploymentConfig(process.env);
    if (!config) console.log("Demo deployment is not configured; skipping.");
    else if (!process.argv.includes("--check")) {
      await deploy(config);
      console.log(`Coolify deployment finished for ${config.sha}.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
