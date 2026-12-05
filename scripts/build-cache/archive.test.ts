import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import JSZip from "jszip";
import { byteLimit, extractArtifact, validateTree } from "./archive";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cache-archive-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
async function extract(zip: JSZip, kind: "app" | "apk") {
  const file = join(dir, "download.zip");
  writeFileSync(
    file,
    await zip.generateAsync({ type: "nodebuffer", platform: "UNIX" }),
  );
  const stage = join(dir, "staged");
  mkdirSync(stage);
  return extractArtifact(file, stage, kind);
}
it.each([0o120777, 0o010644, 0o060644])(
  "rejects ZIP special-file mode %i",
  async (mode) => {
    await expect(
      extract(
        new JSZip().file("client.apk", "data", { unixPermissions: mode }),
        "apk",
      ),
    ).rejects.toThrow(/member type/);
  },
);
it("requires a single regular payload of the requested kind", async () => {
  await expect(
    extract(
      new JSZip().file("one.apk", "first").file("two.apk", "second"),
      "apk",
    ),
  ).rejects.toThrow(/payload/);
});
it("counts streamed bytes across chunks even without a declared size", async () => {
  const chunks = [Buffer.from("ab"), Buffer.from("cd")];
  await expect(
    buffer(Readable.from(chunks).pipe(byteLimit(4))),
  ).resolves.toEqual(Buffer.from("abcd"));
  await expect(
    buffer(Readable.from(chunks).pipe(byteLimit(3))),
  ).rejects.toThrow("size limit");
});
it("preserves executable modes, long PAX names and confined relative links", async () => {
  const root = join(dir, "Client.app");
  mkdirSync(root);
  const long = "a".repeat(125);
  writeFileSync(join(root, long), "contents", { mode: 0o755 });
  symlinkSync(long, join(root, "link"));
  const bytes = execFileSync(
    "tar",
    ["--format", "pax", "-cf", "-", "-C", dir, "Client.app"],
    { env: { ...process.env, COPYFILE_DISABLE: "1" } },
  );
  const path = await extract(new JSZip().file("client.tar", bytes), "app");
  expect(readFileSync(join(path, long), "utf8")).toBe("contents");
  expect(statSync(join(path, long)).mode & 0o777).toBe(0o755);
  expect(readlinkSync(join(path, "link"))).toBe(long);
  expect(() => validateTree(path, false)).toThrow(/symlink/);
});
it.each(["hardlink", "fifo", "device", "outside", "pax-path", "pax-link"])(
  "rejects unsupported tar member %s",
  async (kind) => {
    // Python 3.11 provides tarfile for these fixtures and is required by CONTRIBUTING.md.
    const make = `import sys,tarfile
kind=sys.argv[1]
with tarfile.open(fileobj=sys.stdout.buffer,mode="w|",format=tarfile.PAX_FORMAT) as t:
 m=tarfile.TarInfo("Client.app/member")
 m.type={"hardlink":tarfile.LNKTYPE,"fifo":tarfile.FIFOTYPE,"device":tarfile.CHRTYPE,"outside":tarfile.SYMTYPE,"pax-link":tarfile.SYMTYPE}.get(kind,tarfile.REGTYPE)
 m.linkname="../other" if kind=="outside" else "inside"
 if kind=="pax-path": m.pax_headers={"path":"../other"}
 if kind=="pax-link": m.pax_headers={"linkpath":"../other"}
 t.addfile(m)`;
    const tar = execFileSync("python3", ["-c", make, kind]);
    await expect(
      extract(new JSZip().file("client.tar", tar), "app"),
    ).rejects.toThrow();
  },
);
