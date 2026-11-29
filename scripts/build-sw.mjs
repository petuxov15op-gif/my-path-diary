import { createHash } from "node:crypto"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const output = new URL("../dist/", import.meta.url)
const files = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name !== "sw.js")
  .map(entry => join(entry.parentPath, entry.name))
  .sort()
const digest = createHash("sha256")
const paths = []
for (const file of files) {
  const relativePath = pathToFileURL(file).href.slice(output.href.length)
  digest.update(relativePath).update(await readFile(file))
  paths.push(`./${relativePath}`)
}
const cacheName = `moy-put-${digest.digest("hex").slice(0, 16)}`

await writeFile(new URL("sw.js", output), `
const cacheName = ${JSON.stringify(cacheName)};
const shell = ${JSON.stringify(paths)};
const shellUrls = new Set(shell.map(path => new URL(path, self.registration.scope).href));
self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});
self.addEventListener("activate", event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys
      .filter(key => key.startsWith("moy-put-") && key !== cacheName)
      .map(key => caches.delete(key)))),
    self.clients.claim(),
  ]));
});
self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.open(cacheName)
      .then(cache => cache.match(new URL("./index.html", self.registration.scope)))
      .then(response => response ?? Response.error())));
  } else if (shellUrls.has(request.url)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(request))
      .then(response => response ?? fetch(request)));
  }
});
`)
