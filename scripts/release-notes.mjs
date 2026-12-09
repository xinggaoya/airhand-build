// 生成发布说明（Release 的正文）。
//
//   node scripts/release-notes.mjs --version 0.4.3 --tag v0.4.3 --source ../sakerdesk \
//     --repo xinggaoya/sakerdesk-build --registry ghcr.io/xinggaoya --out notes.md
//
// 两段：
//   * “这次改了什么”：源码仓库的 CHANGELOG.md 里有这一版的小节就用它，没有就用两个 tag
//     之间的提交按 Conventional Commits 分组生成；
//   * “去哪下载”：固定的下载表 + 各平台的注意事项。
//
// 只读，不改任何文件。
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]?.replace(/^--/, "");
  if (key) args.set(key, process.argv[i + 1] ?? "");
}
const version = args.get("version") ?? "";
const tag = args.get("tag") ?? `v${version}`;
const source = args.get("source") ?? ".";
const repo = args.get("repo") ?? "";
const registry = args.get("registry") ?? "";
const out = args.get("out") ?? "";

if (!/^\d+\.\d+\.\d+(-rc\.\d+)?$/.test(version)) {
  console.error(`--version must be X.Y.Z or X.Y.Z-rc.N, got "${version}"`);
  process.exit(1);
}

// ───────────────────────────── 版本比较 ─────────────────────────────

// 和 android/app/build.gradle.kts 的 versionCode 一个规则：正式版的后缀是 99，
// rc.N 是 N。所以 0.4.3 > 0.4.3-rc.7 > 0.4.2。
function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/.exec(text.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? Number(m[4]) : 99];
}

function compareVersions(a, b) {
  for (let i = 0; i < 4; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// ───────────────────────────── 源码仓库 ─────────────────────────────

function git(args) {
  return execFileSync("git", ["-C", source, ...args], { encoding: "utf8" });
}

// 上一个版本：这个 tag 的祖先里、版本号比它小的最大的那个。
// 第一个版本没有“上一个”，返回 null（那就用这个 tag 之前的全部提交）。
function previousTag(current) {
  const currentVersion = parseVersion(current);
  if (!currentVersion) return null;
  const tags = git(["tag", "--merged", tag]).split("\n").map((t) => t.trim()).filter(Boolean);
  let best = null;
  let bestVersion = null;
  for (const t of tags) {
    const v = parseVersion(t);
    if (!v || compareVersions(v, currentVersion) >= 0) continue;
    if (!bestVersion || compareVersions(v, bestVersion) > 0) {
      best = t;
      bestVersion = v;
    }
  }
  return best;
}

// 提交按 Conventional Commits 分组
const GROUPS = [
  { type: "feat", title: "Features" },
  { type: "fix", title: "Fixes" },
  { type: "perf", title: "Performance" },
  { type: "refactor", title: "Refactoring" },
  { type: "docs", title: "Documentation" },
  { type: "test", title: "Tests" },
  { type: "build", title: "Build" },
  { type: "ci", title: "CI" },
  { type: "chore", title: "Chores" },
  { type: "style", title: "Style" },
];

function changesFromGitLog() {
  const prev = previousTag(tag);
  const range = prev ? `${prev}..${tag}` : tag;
  const subjects = git(["log", "--no-merges", "--pretty=format:%s", range])
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!subjects.length) {
    return prev ? `_No commits between ${prev} and ${tag}._` : "_No commits._";
  }
  const buckets = new Map();
  for (const subject of subjects) {
    const m = /^([a-z]+)(\([^)]*\))?!?:/.exec(subject);
    const type = m ? m[1] : "";
    let title = GROUPS.find((g) => g.type === type)?.title ?? "Other changes";
    if (!buckets.has(title)) buckets.set(title, []);
    buckets.get(title).push(subject);
  }
  const order = GROUPS.map((g) => g.title).concat("Other changes");
  const out = [];
  for (const title of order) {
    const items = buckets.get(title);
    if (!items?.length) continue;
    out.push(`### ${title}`, "", ...items.map((s) => `- ${s}`), "");
  }
  return out.join("\n").trim();
}

// CHANGELOG.md 里这一版的小节。标题认 “## 0.4.3”、“## [0.4.3] - 2026-12-06”、
// “## v0.4.3” 这几种写法；正文是标题到下一个同级（或更高级）标题之间的内容。
// 代码块里的内容不算：CHANGELOG.md 里常有示例，示例里的标题不是一节。
function changesFromChangelog() {
  let text;
  try {
    text = readFileSync(`${source}/CHANGELOG.md`, "utf8");
  } catch {
    return null;
  }
  const lines = text.split("\n");
  const heading = /^(\#{1,3})\s*\[?v?(\d+\.\d+\.\d+(?:-rc\.\d+)?)\]?/;
  const isFence = (line) => /^\s*(```|~~~)/.test(line);
  let start = -1;
  let level = 0;
  let fenced = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (isFence(lines[i])) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const m = heading.exec(lines[i]);
    if (m && m[2] === version) {
      start = i;
      level = m[1].length;
      break;
    }
  }
  if (start < 0) return null;
  const body = [];
  fenced = false;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (isFence(lines[i])) {
      fenced = !fenced;
      body.push(lines[i]);
      continue;
    }
    if (!fenced) {
      const h = /^(#{1,6})\s/.exec(lines[i]);
      if (h && h[1].length <= level) break;
    }
    body.push(lines[i]);
  }
  const text2 = body.join("\n").trim();
  return text2.length ? text2 : null;
}

const changes = changesFromChangelog() ?? changesFromGitLog();

// ───────────────────────────── 下载表 ─────────────────────────────

const base = `https://github.com/${repo}/releases/download/${tag}`;
const link = (file) => `[${file}](${base}/${file})`;
const v = version;

const downloads = `## Downloads

| Platform | File |
|---|---|
| Windows 10 / 11 (x64) | ${link(`SakerDesk_${v}_windows-x64-setup.exe`)} |
| macOS 13+ (Apple silicon) | ${link(`SakerDesk_${v}_macos-arm64.dmg`)} |
| macOS 13+ (Intel) | ${link(`SakerDesk_${v}_macos-x64.dmg`)} |
| Linux x64 (Debian 12+ / Ubuntu 24.04+) | ${link(`SakerDesk_${v}_linux-x64.deb`)} |
| Linux arm64 (Debian 12+ / Ubuntu 24.04+) | ${link(`SakerDesk_${v}_linux-arm64.deb`)} |
| Android 7+ (phones, tablets, Android TV / Google TV) | ${link(`SakerDesk_${v}_android.apk`)} |
| iOS / iPadOS 17+ (unsigned) | ${link(`SakerDesk_${v}_ios-unsigned.ipa`)} |
| Relay server, Linux x64 | ${link(`sakerdesk-server_${v}_linux-x64.tar.gz`)} |
| Relay server, Linux arm64 | ${link(`sakerdesk-server_${v}_linux-arm64.tar.gz`)} |
| Relay server, Windows x64 | ${link(`sakerdesk-server_${v}_windows-x64.zip`)} |
| Deploy the relay server | ${link("docker-compose.yml")} |
| Deploy the web console | ${link("web-docker-compose.yml")} |

- **macOS**: ad-hoc signed, not notarized, so macOS refuses to open it ("damaged" / "can't be verified"). After dragging SakerDesk into Applications, run this once in Terminal: \`xattr -dr com.apple.quarantine /Applications/SakerDesk.app\`
- **Android TV / Google TV**: the same APK; sideload it (e.g. \`adb install\`) and it shows up in the TV's launcher. View only, operated entirely with the remote
- **Linux**: \`sudo apt install ./SakerDesk_${v}_linux-x64.deb\` (pulls in the tray, audio and GStreamer dependencies)
- **iOS**: the IPA has no real signature; re-sign it (Sideloadly, AltStore or your own certificate) before installing
- **Relay server**: keeps its certificate and database in \`data/\` next to the program; see [Deploying the relay server](https://github.com/${repo}/blob/main/README.md#deploying-the-relay-server). The Linux builds need glibc 2.31+
- Checksums: ${link("SHA256SUMS.txt")}`;

const docker = `## Docker images

linux/amd64 and linux/arm64. Stable releases also update the \`latest\` tag.

| | Image |
|---|---|
| Relay server | \`${registry}/sakerdesk-server:${v}\` |
| Web console | \`${registry}/sakerdesk-web:${v}\` |

The compose files above use these images: upgrade with \`docker compose pull && docker compose up -d\` (back up the relay's \`data/\` first).`;

const notes = `## What's new

${changes}

${downloads}

${docker}
`;

if (out) {
  writeFileSync(out, notes);
  console.log(`==> Wrote ${out} (${notes.length} bytes)`);
} else {
  process.stdout.write(notes);
}
