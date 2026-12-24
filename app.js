"use strict";

/* The lookup finds a post's video files. The files themselves come straight from X. */
const LOOKUP = "https://x-lookup.page-gate.workers.dev";
const HOLD_LIMIT = 700e6; // more than this can't be held in a phone's memory

const $ = (id) => document.getElementById(id);
const form = $("form"), url = $("url"), go = $("go"), player = $("player"), screen_ = $("screen");
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

let step = "idle";   // idle, typed, finding, found, getting, ready
let post = null, on = [], shown = 0, quality = 0;
let turn = 0;        // number of the newest lookup, so older replies are ignored
let transfer = null; // stops a download that was cancelled
let files = [];      // downloaded and waiting to be saved

/* Links */
function postId(text) {
  const m = /(?:^|[/.\s])(?:x|twitter)\.com\/(?:i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,19})(?!\d)/i.exec(text);
  return m ? m[1] : "";
}

/* Formatting */
function size(bytes) {
  if (!bytes) return "";
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + " GB";
  if (bytes >= 1e7) return Math.round(bytes / 1e6) + " MB";
  return Math.max(bytes / 1e6, 0.1).toFixed(1) + " MB";
}
function clock(ms) {
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
const lengthOf = (v) => (v.type === "animated_gif" ? "GIF" : v.duration_ms ? clock(v.duration_ms) : "Video");

/* Quality. A video's "1080p" is its shorter side, whichever way up it is. */
const lines = (f) => (f.width && f.height ? Math.min(f.width, f.height) : 0);
const chosen = () => (post ? post.videos.filter((v, i) => on[i]) : []);
const levels = () => [...new Set(chosen().flatMap((v) => v.variants.map(lines)))].sort((a, b) => b - a);
// The best file that is no bigger than the choice, or the smallest one there is.
const pick = (v, level) => v.variants.find((f) => lines(f) <= level) || v.variants[v.variants.length - 1];
const bytes = (v, f) => (f.bitrate && v.duration_ms ? (f.bitrate * v.duration_ms) / 8000 : 0);
const total = (level) => chosen().reduce((n, v) => n + bytes(v, pick(v, level)), 0);

/* Drawing */
function say(text, bad = false) {
  $("say").textContent = text;
  $("say").classList.toggle("bad", bad);
  $("field").classList.toggle("bad", bad);
  url.setAttribute("aria-invalid", String(bad));
}
function flag(text, side = "", p = 0) {
  for (const el of go.querySelectorAll("b")) el.textContent = text;
  for (const el of go.querySelectorAll("i")) el.textContent = side;
  go.style.setProperty("--p", p);
}
function today(t) {
  if (!t) return;
  const cents = t.used * 0.5;
  $("today").textContent = `${t.used} of ${t.limit} lookups used today, about ${cents >= 100 ? "$" + (cents / 100).toFixed(2) : cents + "¢"}`;
}
function draw() {
  const count = chosen().length, what = count > 1 ? `${count} videos` : post && post.videos[shown].type === "animated_gif" && count === 1 ? "GIF" : "video";
  const busy = step === "getting";
  $("paste").textContent = busy ? "Cancel" : url.value ? "Clear" : "Paste";
  $("paste").hidden = !url.value && !(navigator.clipboard && navigator.clipboard.readText);
  url.readOnly = busy;
  $("clips").disabled = $("sizes").disabled = busy;
  if (step === "idle") flag("Download video");
  if (step === "typed") flag("Find video", "", 1);
  if (step === "finding") flag("Finding the video");
  if (step === "found") flag(`Download ${what}`, count ? size(total(quality)) : "", count ? 1 : 0);
  if (step === "ready") flag(`Save ${what}`, size(files.reduce((n, f) => n + f.size, 0)), 1);
  go.setAttribute("aria-disabled", String(["idle", "finding", "getting"].includes(step) || (step === "found" && !count)));
}
function drawSizes() {
  const list = levels();
  if (!list.includes(quality)) quality = list.find((l) => l <= quality) ?? list[list.length - 1] ?? 0;
  $("sizes").hidden = !list.length;
  const box = $("sizes").querySelector("div");
  box.style.setProperty("--cols", Math.min(list.length, 5));
  box.replaceChildren(...list.map((level) => {
    const label = document.createElement("label"), input = document.createElement("input"), text = document.createElement("span"), name = document.createElement("b");
    Object.assign(input, { type: "radio", name: "quality", value: level, checked: level === quality });
    name.textContent = level ? level + "p" : "Original";
    text.append(name, size(total(level)));
    label.append(input, text);
    return label;
  }));
}
function show(i) {
  shown = i;
  const v = post.videos[i], small = v.variants[v.variants.length - 1], big = v.variants[0];
  const w = v.width || big.width || 16, h = v.height || big.height || 9;
  const scale = Math.min(316 / w, 268 / h);
  screen_.style.setProperty("--w", Math.max(w * scale, 90));
  screen_.style.setProperty("--h", Math.max(h * scale, 90));
  player.poster = v.poster || "";
  player.src = small.url;
  player.loop = v.type === "animated_gif";
}
function cover(hide) {
  screen_.classList.toggle("covered", hide);
  $("cover").hidden = !hide;
  player.controls = !hide;
  player.tabIndex = hide ? -1 : 0;
  if (hide) player.pause();
}
function drawPost() {
  const many = Boolean(post) && post.videos.length > 1;
  $("logo").hidden = Boolean(post);
  $("small").hidden = $("player").hidden = !post;
  $("about").hidden = Boolean(post);
  $("clips").hidden = !many;
  if (!post) {
    screen_.style.removeProperty("--w");
    screen_.style.removeProperty("--h");
    player.removeAttribute("src");
    player.removeAttribute("poster");
    player.load();
    cover(false);
    $("sizes").hidden = true;
    return;
  }
  $("clips").querySelector("div").replaceChildren(...(many ? post.videos : []).map((v, i) => {
    const label = document.createElement("label"), input = document.createElement("input");
    Object.assign(input, { type: "checkbox", checked: on[i], value: i });
    input.setAttribute("aria-label", `Video ${i + 1}, ${lengthOf(v)}`);
    label.append(input, lengthOf(v));
    return label;
  }));
  show(0);
  cover(post.sensitive);
  drawSizes();
}

/* Looking up a post */
const WHY = {
  bad_id: "That link doesn’t look right. Copy it from the post’s share menu.",
  not_found: "X won’t show that post. It may be deleted, or from a private account.",
  credits: "Your X credit has run out. Add more in X’s developer console.",
  limit: "Today’s lookups are used up. They start again at midnight, Denver time.",
  busy: "X is asking us to slow down. Try again in a few minutes.",
  source: "X didn’t answer properly. Try again in a minute.",
};
async function ask(path) {
  const token = await Gate.token();
  let reply;
  try {
    reply = await fetch(LOOKUP + path, { headers: { Authorization: "Bearer " + token } });
  } catch {
    throw new Error("Couldn’t reach the lookup. Check your connection.");
  }
  const data = await reply.json().catch(() => ({}));
  today(data.today);
  if (reply.status === 401) { gateSignOut(); throw new Error("Your sign-in ended. Sign in again."); }
  if (!reply.ok) throw new Error(WHY[data.error] || WHY.source);
  return data;
}
function reset() {
  turn++;
  forget();
  if (transfer) transfer.abort();
  post = null; on = []; files = [];
  drawPost();
}
async function look() {
  const id = postId(url.value);
  reset();
  if (!id) { step = url.value.trim() ? "typed" : "idle"; say(url.value.trim() ? "That isn’t a link to an X post. Copy it from the post’s share menu." : "", Boolean(url.value.trim())); draw(); return; }
  const mine = turn;
  step = "finding"; say("Finding the video…"); draw();
  try {
    const found = await ask("/post?id=" + id);
    if (mine !== turn) return;
    if (!found.videos.length) throw new Error("That post doesn’t have a video. Try another link.");
    post = found;
    on = post.videos.map(() => true);
    quality = Infinity;
    drawPost();
    quality = levels()[0];
    drawSizes();
    step = "found";
    describe();
  } catch (error) {
    if (mine !== turn) return;
    step = "typed"; say(error.message, true);
  }
  draw();
}
function describe() {
  say(`${post.videos.length > 1 ? `${post.videos.length} videos` : lengthOf(post.videos[0])} from @${post.author.username}`);
}

/* Downloading */
async function download() {
  const jobs = post.videos.map((v, i) => ({ v, i })).filter(({ i }) => on[i]).map(({ v, i }) => ({ v, i, f: pick(v, quality) }));
  if (!jobs.length) return;
  if (total(quality) > HOLD_LIMIT) { say("That’s too big to download in one go. Pick a lower quality or fewer videos.", true); return; }
  const mine = turn, stop = (transfer = new AbortController());
  const guess = jobs.map(({ v, f }) => bytes(v, f) || 1e6), got = jobs.map(() => 0);
  const progress = () => {
    const p = Math.min(got.reduce((a, b) => a + b, 0) / guess.reduce((a, b) => a + b, 0), 1);
    flag("Downloading", Math.round(p * 100) + "%", p);
  };
  step = "getting"; say("Keep this page open until it finishes."); draw(); progress();
  try {
    const done = [];
    for (const [n, { i, f }] of jobs.entries()) {
      // X refuses requests that name another site, so none is sent.
      const reply = await fetch(f.url, { signal: stop.signal, referrerPolicy: "no-referrer", credentials: "omit" });
      if (!reply.ok) throw new Error();
      const length = Number(reply.headers.get("Content-Length"));
      if (length) guess[n] = length;
      const reader = reply.body.getReader(), parts = [];
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        parts.push(value);
        got[n] += value.length;
        if (!length) guess[n] = Math.max(guess[n], got[n]);
        progress();
      }
      if (length && got[n] !== length) throw new Error();
      guess[n] = got[n];
      done.push(new File(parts, `${post.author.username || "x"}-${post.id}${post.videos.length > 1 ? "-" + (i + 1) : ""}.mp4`, { type: "video/mp4" }));
    }
    if (mine !== turn) return;
    files = done;
    step = "ready";
    if (canShare()) say("Ready. Save opens the share menu.");
    else { store(); return; }
  } catch (error) {
    if (mine !== turn) return;
    step = "found";
    if (stop.signal.aborted) describe();
    else say("The download stopped partway. Check your connection and try again.", true);
  } finally {
    if (transfer === stop) transfer = null;
    if (mine === turn) draw();
  }
}

/* Saving. On an iPhone the share menu only opens from a tap, so it gets a tap of its own. */
const canShare = () => IOS && Boolean(navigator.canShare) && navigator.canShare({ files });
function store() {
  for (const file of files) {
    const link = document.createElement("a"), href = URL.createObjectURL(file);
    link.href = href; link.download = file.name; link.hidden = true;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
  }
  say("Saved to your downloads.");
}
async function save() {
  if (!canShare()) { store(); return; }
  try {
    await navigator.share({ files });
    say("Shared. Tap Save to open the menu again.");
  } catch (error) {
    if (error.name !== "AbortError") say("The share menu didn’t open. Tap Save again.", true);
  }
}

/* Updating reloads the page. The link and the video it found are kept for the reload, so they don't need a second paid lookup. */
const KEPT = "xdl-kept", KEPT_LASTS = 120000;
function forget() { try { sessionStorage.removeItem(KEPT); } catch {} }
window.beforeUpdate = () => {
  if (url.value.trim()) sessionStorage.setItem(KEPT, JSON.stringify({ at: Date.now(), url: url.value, post, on, quality }));
};
function restore() {
  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem(KEPT)); } catch {}
  forget();
  if (!kept || Date.now() - kept.at > KEPT_LASTS) return;
  url.value = kept.url;
  step = "typed";
  if (!kept.post) return;
  ({ post, on } = kept);
  drawPost();
  quality = kept.quality;
  drawSizes();
  step = "found";
  describe();
}

/* Controls */
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (step === "typed") look();
  else if (step === "found") download();
  else if (step === "ready") save();
});
url.addEventListener("input", (event) => {
  // A lookup costs money, so typing waits for the button. Pasting a link looks it up at once.
  if (event.inputType === "insertFromPaste" && postId(url.value)) { look(); return; }
  reset(); step = url.value.trim() ? "typed" : "idle"; say(""); draw();
});
$("paste").addEventListener("click", async () => {
  if (step === "getting") { transfer.abort(); return; }
  if (url.value) { url.value = ""; look(); url.focus(); return; }
  try {
    url.value = (await navigator.clipboard.readText()).trim();
  } catch {
    say("Your browser blocked the clipboard. Press and hold in the field to paste.", true);
    url.focus();
    return;
  }
  look();
});
function changed() { files = []; step = "found"; describe(); draw(); }
$("sizes").addEventListener("change", (event) => { quality = Number(event.target.value); changed(); });
$("clips").addEventListener("change", (event) => {
  const i = Number(event.target.value);
  on[i] = event.target.checked;
  if (i !== shown) show(i);
  drawSizes(); changed();
});
$("cover").addEventListener("click", () => { cover(false); player.focus(); });
$("out").addEventListener("click", () => gateSignOut());
window.addEventListener("beforeunload", (event) => { if (step === "getting") event.preventDefault(); });

restore();
draw();
ask("/today").catch(() => {});
