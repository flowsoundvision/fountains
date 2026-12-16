/* Keeps the installation on the device so it works without internet.
   The video is uploaded in pieces (hosts like Netlify limit file size);
   it is joined back into one file here and saved on the device.
   Change VERSION whenever you upload new files, so tablets pick them up. */
const VERSION = "fountains-ipad-v9";
const FILES = [
  "./", "./index.html", "./manifest.webmanifest",
  "./whitenoise.mp3", "./fountain_audio.mp3", "./keys.mp3", "./guitar.mp3", "./bass.mp3", "./percussion.mp3",
  "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png"
];
const VIDEO = "./fountains.mp4";
const VIDEO_PARTS = ["./fountains.mp4.part1", "./fountains.mp4.part2", "./fountains.mp4.part3", "./fountains.mp4.part4"];

async function saveVideo(cache) {
  const blobs = [];
  for (const part of VIDEO_PARTS) {
    const r = await fetch(part, { cache: "reload" });
    if (!r.ok) throw new Error("Missing video piece: " + part);
    blobs.push(await r.blob());
  }
  const video = new Blob(blobs, { type: "video/mp4" });
  await cache.put(VIDEO, new Response(video, {
    headers: { "Content-Type": "video/mp4", "Content-Length": String(video.size), "Accept-Ranges": "bytes" }
  }));
}

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(FILES).then(() => saveVideo(c)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Video players ask for pieces of the file (Range requests); answer them from the saved copy. */
async function partial(request, response) {
  const blob = await response.blob();
  const m = /bytes=(\d*)-(\d*)/.exec(request.headers.get("range") || "");
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : blob.size - 1;
  if (m && !m[1] && m[2]) { start = blob.size - parseInt(m[2], 10); end = blob.size - 1; }
  end = Math.min(end, blob.size - 1);
  if (start >= blob.size || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + blob.size } });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": response.headers.get("Content-Type") || "video/mp4",
      "Content-Range": "bytes " + start + "-" + end + "/" + blob.size,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes"
    }
  });
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return; // Google Sheet etc. go straight out
  /* The page itself: try the website first (so updates arrive), the saved copy if offline or slow */
  const path = new URL(req.url).pathname;
  if (req.mode === "navigate" || path.endsWith("/") || path.endsWith("/index.html")) {
    event.respondWith((async () => {
      const cache = await caches.open(VERSION);
      try {
        const fresh = await Promise.race([
          fetch(req, { cache: "no-store" }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("slow")), 4000))
        ]);
        if (fresh && fresh.ok) {
          if (path.endsWith("/") || path.endsWith("/index.html")) {
            await Promise.all([cache.put("./", fresh.clone()), cache.put("./index.html", fresh.clone())]);
          }
          return fresh;
        }
      } catch (e) {}
      return (await cache.match(req, { ignoreSearch: true })) || (await cache.match("./index.html")) ||
        new Response("Offline", { status: 503 });
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    let hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return req.headers.has("range") ? partial(req, hit) : hit;
    try { return await fetch(req); }
    catch (e) { return new Response("Offline", { status: 503 }); }
  })());
});
