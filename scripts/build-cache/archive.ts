import {
  chmodSync,
  closeSync,
  createReadStream,
  createWriteStream,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import StreamZip from "node-stream-zip";
import {
  MAX_ARCHIVE_MEMBERS,
  MAX_EXPANDED_BYTES,
  MAX_PAX_HEADER_BYTES,
} from "../../constants/BuildCache";
import type { BinaryKind } from "./variants";

export const byteLimit = (
  limit: number,
  progress?: (bytes: number) => void,
) => {
  let total = 0;
  return new Transform({
    transform(chunk, _encoding, cb) {
      total += chunk.length;
      if (total <= limit) progress?.(total);
      cb(
        total > limit ? new Error("Artifact exceeds size limit") : null,
        chunk,
      );
    },
  });
};

export const within = (parent: string, path: string) => {
  const rel = relative(parent, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

const safeName = (name: string) => {
  if (
    !name ||
    /[\\:\p{Cc}]/u.test(name) ||
    name.split("/").some((p) => !p || p === "." || p === "..")
  ) {
    throw new Error("Unsafe archive member name");
  }
  return name;
};

export function validateTree(root: string, allowLinks: boolean) {
  if (!lstatSync(root).isDirectory())
    throw new Error("Expected an app directory");
  const realRoot = realpathSync.native(root);
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isSymbolicLink()) {
        const target = readlinkSync(path);
        if (
          !allowLinks ||
          isAbsolute(target) ||
          /[\\:]/.test(target) ||
          !within(root, resolve(dir, target)) ||
          !within(realRoot, realpathSync.native(path))
        ) {
          throw new Error("Unsupported app symlink");
        }
      } else if (!stat.isFile() || stat.nlink !== 1)
        throw new Error("Unsupported app member");
    }
  };
  walk(root);
}

const field = (block: Buffer, start: number, length: number) =>
  block.toString("utf8", start, start + length).split("\0")[0];
const octal = (value: string) => {
  if (!/^[0-7]+$/.test(value.trim()))
    throw new Error("Invalid tar numeric field");
  return Number.parseInt(value, 8);
};

// Only these attributes change how a member is extracted; keeping the rest would
// be copied again for every member.
const CONSUMED_PAX_KEYS = new Set(["path", "size", "linkpath"]);

// PAX lengths count bytes, including the decimal length, space and final newline.
function pax(data: Buffer) {
  const attributes: Record<string, string> = Object.create(null);
  for (let offset = 0; offset < data.length; ) {
    const space = data.indexOf(32, offset);
    const length = Number(data.toString("ascii", offset, space));
    const end = offset + length;
    if (
      space <= offset ||
      !Number.isSafeInteger(length) ||
      end <= space + 1 ||
      end > data.length ||
      data[end - 1] !== 10
    )
      throw new Error("Invalid PAX record");
    const record = data.toString("utf8", space + 1, end - 1);
    const eq = record.indexOf("=");
    if (
      eq < 1 ||
      record.startsWith("GNU.sparse") ||
      record.startsWith("SCHILY.filetype")
    )
      throw new Error("Unsupported PAX record");
    const key = record.slice(0, eq);
    if (CONSUMED_PAX_KEYS.has(key)) attributes[key] = record.slice(eq + 1);
    offset = end;
  }
  return attributes;
}

type TarMember = {
  name: string;
  type: string;
  mode: number;
  size: number;
  offset: number;
  target: string;
};

function inspectTar(path: string) {
  const fd = openSync(path, "r");
  const members: TarMember[] = [];
  const seen = new Set<string>();
  const links = new Map<string, string>();
  let root = "";
  try {
    const bytes = fstatSync(fd).size;
    const read = (offset: number, size: number) => {
      const data = Buffer.alloc(size);
      if (readSync(fd, data, 0, size, offset) !== size)
        throw new Error("Truncated tar");
      return data;
    };
    let local: Record<string, string> = {};
    let global: Record<string, string> = {};
    for (let pos = 0; ; ) {
      const block = read(pos, 512);
      pos += 512;
      if (block.every((byte) => byte === 0)) break;
      const sum = block.reduce(
        (n, byte, i) => n + (i >= 148 && i < 156 ? 32 : byte),
        0,
      );
      if (
        sum !== octal(field(block, 148, 8)) ||
        field(block, 257, 6).trim() !== "ustar"
      )
        throw new Error("Invalid ustar header");
      const type = field(block, 156, 1) || "0";
      let size = octal(field(block, 124, 12));
      if (type === "x" || type === "g") {
        if (size > MAX_PAX_HEADER_BYTES)
          throw new Error("Oversized PAX header");
        const attrs = pax(read(pos, size));
        if (type === "x") local = { ...local, ...attrs };
        else global = { ...global, ...attrs };
      } else {
        const attrs = { ...global, ...local };
        local = {};
        const raw = [field(block, 345, 155), field(block, 0, 100)]
          .filter(Boolean)
          .join("/");
        const name = safeName((attrs.path ?? raw).replace(/\/$/, ""));
        const key = name.normalize("NFC").toLowerCase();
        root ||= name.split("/")[0];
        size = Number(attrs.size ?? size);
        if (
          !Number.isSafeInteger(size) ||
          size < 0 ||
          pos + size > bytes ||
          !root.endsWith(".app") ||
          (name !== root && !name.startsWith(`${root}/`)) ||
          seen.has(key) ||
          seen.size >= MAX_ARCHIVE_MEMBERS
        )
          throw new Error("Invalid simulator app tar");
        if (
          !["0", "2", "5"].includes(type) ||
          (type !== "0" && size !== 0) ||
          (name === root && type !== "5")
        )
          throw new Error("Unsupported tar member type");
        const target = attrs.linkpath ?? field(block, 157, 100);
        if (type === "2") {
          if (
            !target ||
            isAbsolute(target) ||
            /[\\:\p{Cc}]/u.test(target) ||
            !within(root, resolve(dirname(name), target))
          )
            throw new Error("Unsafe tar symlink");
          links.set(key, target);
        }
        seen.add(key);
        members.push({
          name,
          type,
          mode: octal(field(block, 100, 8)) & 0o777,
          size,
          offset: pos,
          target,
        });
      }
      pos += Math.ceil(size / 512) * 512;
    }
    if (!members.length) throw new Error("Empty app tar");
    for (const member of members) {
      let parent = dirname(member.name.normalize("NFC").toLowerCase());
      while (parent !== ".") {
        if (links.has(parent))
          throw new Error("Tar member has a symlink parent");
        parent = dirname(parent);
      }
    }
    // Resolve each component in filesystem order. Following a link before ".."
    // can leave the bundle even when normalizing the original string stays inside.
    for (const [name, target] of links) {
      const resolved = dirname(name).split("/");
      const pending = target.split("/");
      let hops = 0;
      while (pending.length) {
        const part = pending.shift()!;
        if (!part || part === ".") continue;
        if (part === "..") {
          if (resolved.length <= 1) throw new Error("Escaping tar symlink");
          resolved.pop();
        } else {
          resolved.push(part.normalize("NFC").toLowerCase());
          const next = links.get(resolved.join("/"));
          if (next !== undefined) {
            if (++hops > 40) throw new Error("Cyclic tar symlink");
            resolved.pop();
            pending.unshift(...next.split("/"));
          }
        }
      }
    }
    return { root, members };
  } finally {
    closeSync(fd);
  }
}

export async function extractArtifact(
  zipPath: string,
  staging: string,
  kind: BinaryKind,
) {
  const zip = new StreamZip.async({ file: zipPath });
  const payload = join(
    staging,
    kind === "app" ? "simulator.tar" : "Streamyfin.apk",
  );
  try {
    // Only trusted-repo downloads capped at MAX_DOWNLOAD_BYTES reach this reader,
    // so we enforce MAX_ARCHIVE_MEMBERS on the parsed directory.
    const entries = Object.values(await zip.entries());
    if (
      entries.length !== (await zip.entriesCount) ||
      entries.length > MAX_ARCHIVE_MEMBERS
    )
      throw new Error("Invalid ZIP directory");
    for (const entry of entries) {
      safeName(entry.name.replace(/\/$/, ""));
      const type = (entry.attr >>> 16) & 0o170000;
      if (type && type !== (entry.isDirectory ? 0o040000 : 0o100000))
        throw new Error("Unsupported ZIP member type");
      if (entry.isDirectory && entry.size)
        throw new Error("Invalid ZIP directory size");
    }
    const files = entries.filter((e) => !e.isDirectory);
    const [entry] = files;
    if (
      files.length !== 1 ||
      !entry.name.endsWith(kind === "app" ? ".tar" : ".apk") ||
      entry.size <= 0 ||
      entry.size > MAX_EXPANDED_BYTES
    )
      throw new Error("Unexpected artifact payload");
    await pipeline(
      await zip.stream(entry),
      byteLimit(entry.size),
      createWriteStream(payload, { flags: "wx" }),
    );
    if (lstatSync(payload).size !== entry.size)
      throw new Error("Truncated ZIP payload");
  } finally {
    await zip.close();
  }
  if (kind === "apk") return payload;

  const { root, members } = inspectTar(payload);
  // Create symlinks last so no archived link can redirect a file write.
  for (const { name, type, mode, size, offset } of members) {
    const path = join(staging, name);
    mkdirSync(type === "5" ? path : dirname(path), { recursive: true });
    if (type !== "0") continue;
    const out = createWriteStream(path, { flags: "wx", mode });
    if (size)
      await pipeline(
        createReadStream(payload, { start: offset, end: offset + size - 1 }),
        out,
      );
    else await pipeline([], out);
    chmodSync(path, mode);
  }
  for (const { name, type, target } of members)
    if (type === "2") symlinkSync(target, join(staging, name));
  for (const { name, type, mode } of members.reverse()) {
    if (type === "5") chmodSync(join(staging, name), mode);
  }
  const app = join(staging, root);
  validateTree(app, true);
  return app;
}
