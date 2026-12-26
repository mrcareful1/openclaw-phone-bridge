import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, chmod, symlink, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCredentialVault } from "../src/credential-vault.mjs";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "openclaw-vault-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "credentials.vault");
  const key = Buffer.alloc(32, 7);
  const vault = createCredentialVault({ path, keyProvider: async () => key });
  return { dir, path, key, vault };
}

test("encrypts credentials at rest and returns only scoped credentials", async t => {
  const { path, vault } = await fixture(t);
  const secret = { accessToken: "token-never-write-plaintext", refreshToken: "refresh-value" };
  await vault.put({ connectorId: "gmail", accountId: "owner-primary", credential: secret });
  assert.deepEqual(await vault.get({ connectorId: "gmail", accountId: "owner-primary" }), secret);
  assert.equal(await vault.get({ connectorId: "gmail", accountId: "other-account" }), null);
  const bytes = await readFile(path, "utf8");
  assert.equal(bytes.includes(secret.accessToken), false);
  assert.equal(bytes.includes(secret.refreshToken), false);
  assert.deepEqual(await vault.listMetadata(), [{
    connectorId: "gmail", accountId: "owner-primary",
    createdAt: (await vault.listMetadata())[0].createdAt,
    updatedAt: (await vault.listMetadata())[0].updatedAt
  }]);
});

test("wrong host key fails authentication without returning data", async t => {
  const { path, vault } = await fixture(t);
  await vault.put({ connectorId: "calendar", accountId: "owner", credential: { token: "secret" } });
  const wrong = createCredentialVault({ path, keyProvider: async () => Buffer.alloc(32, 8) });
  await assert.rejects(wrong.get({ connectorId: "calendar", accountId: "owner" }));
});

test("revocation removes only the selected connector account", async t => {
  const { vault } = await fixture(t);
  await vault.put({ connectorId: "gmail", accountId: "a", credential: { token: "one" } });
  await vault.put({ connectorId: "gmail", accountId: "b", credential: { token: "two" } });
  assert.deepEqual(await vault.revoke({ connectorId: "gmail", accountId: "a" }), { revoked: true });
  assert.equal(await vault.get({ connectorId: "gmail", accountId: "a" }), null);
  assert.deepEqual(await vault.get({ connectorId: "gmail", accountId: "b" }), { token: "two" });
});

test("refuses a symlink vault path", async t => {
  const { path, vault, dir } = await fixture(t);
  await vault.put({ connectorId: "drive", accountId: "owner", credential: { token: "secret" } });
  const target = join(dir, "real.vault");
  await rename(path, target);
  await symlink(target, path);
  await assert.rejects(vault.get({ connectorId: "drive", accountId: "owner" }), /symbolic link/u);
});

test("refuses broad file permissions and invalid key material", async t => {
  const { path, vault, key } = await fixture(t);
  await vault.put({ connectorId: "drive", accountId: "owner", credential: { token: "secret" } });
  await chmod(path, 0o644);
  await assert.rejects(vault.get({ connectorId: "drive", accountId: "owner" }), /owner-only/u);
  const badKeyVault = createCredentialVault({ path: path + ".other", keyProvider: async () => Buffer.alloc(16) });
  await assert.rejects(badKeyVault.get({ connectorId: "x", accountId: "y" }), /32-byte/u);
});

test("rejects invalid identifiers and non-object credentials", async t => {
  const { vault } = await fixture(t);
  await assert.rejects(vault.put({ connectorId: "../gmail", accountId: "owner", credential: { token: "x" } }));
  await assert.rejects(vault.put({ connectorId: "gmail", accountId: "owner", credential: "token" }));
});
