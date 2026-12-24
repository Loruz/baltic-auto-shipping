import assert from "node:assert/strict";
import test from "node:test";
import { deploy, deploymentConfig } from "./deploy-coolify.mjs";

const env = {
  DEPLOY_ENV: "production",
  IMAGE_TAG: "a".repeat(40),
  COOLIFY_WEBHOOK: "https://coolify.example.com/api/v1/deploy?uuid=app123&force=false",
  COOLIFY_TOKEN: "private-token",
};
const config = deploymentConfig(env);
function mock(responses) {
  const calls = [];
  return {
    calls,
    sleep: async () => {},
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      const body = responses.shift();
      assert.notEqual(body, undefined, "unexpected API call");
      return { ok: true, json: async () => body };
    },
  };
}
const queued = { deployments: [{ resource_uuid: "app123", deployment_uuid: "deploy123" }] };

test("only entirely unconfigured demo can skip; partial config and production fail", () => {
  assert.equal(deploymentConfig({ DEPLOY_ENV: "demo" }), null);
  assert.throws(() => deploymentConfig({ DEPLOY_ENV: "production" }));
  assert.throws(() => deploymentConfig({ DEPLOY_ENV: "demo", COOLIFY_TOKEN: "x" }));
});
test("rejects unsafe webhook targets and invalid commit before any request", () => {
  for (const webhook of [
    "http://coolify.example.com/api/v1/deploy?uuid=x",
    "https://coolify.example.com/api/v1/deploy?uuid=x,y",
    "https://coolify.example.com/api/v1/deploy?uuid=x&uuid=y",
    "https://coolify.example.com/api/v1/deploy?tag=production",
    "https://user:pass@coolify.example.com/api/v1/deploy?uuid=x",
  ])
    assert.throws(() => deploymentConfig({ ...env, COOLIFY_WEBHOOK: webhook }));
  assert.throws(() => deploymentConfig({ ...env, IMAGE_TAG: "main" }));
});
test("pins SHA before enqueue and waits through queued/running until finished", async () => {
  const options = mock([
    [],
    queued,
    { status: "queued" },
    { status: "in_progress" },
    { status: "finished" },
  ]);
  assert.equal(await deploy(config, options), "deploy123");
  assert.equal(options.calls[0].method, "PATCH");
  assert.equal(JSON.parse(options.calls[0].body).data[0].value, env.IMAGE_TAG);
  assert.equal(options.calls[0].url, `${config.base}/applications/app123/envs/bulk`);
  assert.equal(options.calls[1].method, "POST");
  assert.equal(options.calls[4].url, `${config.base}/deployments/deploy123`);
});
test("fails on every unsuccessful terminal state and unknown state", async () => {
  for (const status of ["failed", "cancelled-by-user", "skipped", "unknown"])
    await assert.rejects(deploy(config, mock([[], queued, { status }])));
});
test("does not trigger deployment after failed env update or expose error body", async () => {
  let calls = 0;
  await assert.rejects(
    deploy(config, {
      fetch: async () => {
        calls++;
        return { ok: false, status: 403, json: async () => ({ secret: "private" }) };
      },
    }),
    /HTTP 403/,
  );
  assert.equal(calls, 1);
});
test("rejects missing or mismatched enqueue identifiers", async () => {
  for (const result of [
    {},
    { deployments: [] },
    { deployments: [{ resource_uuid: "other", deployment_uuid: "id" }] },
  ])
    await assert.rejects(deploy(config, mock([[], result])));
});
test("times out without re-enqueueing a deployment", async () => {
  let clock = 0;
  const options = mock([[], queued, { status: "in_progress" }]);
  options.now = () => clock;
  options.timeoutMs = 1;
  options.sleep = async () => {
    clock = 2;
  };
  await assert.rejects(deploy(config, options), /timed out/);
  assert.equal(options.calls.filter((call) => call.method === "POST").length, 1);
});
