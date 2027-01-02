/** The guards in front of every route, and what may come in as a picture. Run: pnpm --filter @metamagic/api check:security */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import cookie from "@fastify/cookie";
import Fastify from "fastify";

process.env.CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "metamagic-check-"));
const { registerRequestGuards } = await import("../src/security.js");
const { registerAuth, SESSION_COOKIE } = await import("../src/auth.js");
const { PlexClient, fitArtwork } = await import("../src/plex.js");
const { fetchRemoteImage } = await import("../src/remote-image.js");
const { applyArtworkSchema } = await import("@metamagic/shared");

const app = Fastify();
await app.register(cookie);
registerRequestGuards(app);
registerAuth(app);
app.post("/api/run", async () => "ran");
app.get("/api/library/sections/:id/items", async () => "listed");

const json = { "content-type": "application/json" };
const user = { username: "me", password: "right password" };
const post = (url: string, payload?: object, headers: Record<string, string> = json) =>
  app.inject({ method: "POST", url, headers, payload });
const login = (password: string) => post("/api/auth/login", { ...user, password });

// Only one account, however many ask at once
const setups = await Promise.all([1, 2, 3].map(() => post("/api/auth/setup", user)));
assert.deepEqual(setups.map((r) => r.statusCode).sort(), [200, 403, 403]);
const session = setups.find((r) => r.statusCode === 200)!.cookies[0];
assert.ok(session.httpOnly && session.sameSite === "Lax");
const signedIn = { cookie: `${SESSION_COOKIE}=${session.value}` };

// Signed out: nothing. Signed in: not from another page's form, however the address is written
for (const url of ["/api/run", "/%61pi/run"]) {
  assert.equal((await post(url, {})).statusCode, 401);
  assert.equal((await post(url, undefined, signedIn)).statusCode, 403);
  assert.equal((await post(url, undefined, { ...signedIn, "x-metamagic": "1" })).body, "ran");
}
for (const url of ["/api/library/sections/1%2f..%2fx/items", "/api/library/%73ections/1%2f..%2fx/items"]) {
  assert.equal((await app.inject({ url, headers: signedIn })).statusCode, 400);
}

// Guesses sent all at once count too
const guesses = await Promise.all(Array.from({ length: 40 }, () => login("wrong password")));
assert.equal(guesses.filter((r) => r.statusCode === 401).length, 10);
assert.equal((await login(user.password)).statusCode, 429);
const change = await post("/api/auth/password", { currentPassword: "guess", newPassword: "new password" }, { ...json, ...signedIn });
assert.equal(change.statusCode, 429);
await app.close();

// An id can't climb out of its place in the address
await assert.rejects(new PlexClient("http://127.0.0.1:9", "token").item("../../:/prefs"), /Invalid id/);

// Pictures only, and never more than fits
for (const file of ["not a picture", "<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>"]) {
  await assert.rejects(fitArtwork(Buffer.from(file), "image/png"), /isn't a picture/);
}
const endless = http.createServer((_req, res) => {
  res.writeHead(200, { "content-type": "image/png" });
  const more = () => {
    while (!res.destroyed && res.write(Buffer.alloc(1024 * 1024)));
  };
  res.on("drain", more);
  more();
});
await new Promise<void>((ready) => endless.listen(0, "127.0.0.1", ready));
await assert.rejects(fetchRemoteImage(`http://127.0.0.1:${(endless.address() as AddressInfo).port}/`), /larger than 25 MB/);
endless.closeAllConnections();
endless.close();
const link = (sourceUrl: string) => applyArtworkSchema.safeParse({ kind: "poster", url: "x", sourceUrl }).success;
assert.deepEqual([link("https://a.b/c"), link("javascript:alert(1)")], [true, false]);

console.log("Security checks OK");
process.exit();
