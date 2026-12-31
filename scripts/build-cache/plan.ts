/**
 * Prints the debug builds CI still has to publish, as a job matrix: one job for
 * each platform, with the tag of each build it misses. Fails when the package is
 * private: every run would compile builds nobody can download.
 */
import { appendFileSync } from "node:fs";
import { buildTag, fingerprint, type Platform } from "./fingerprint";
import { findBuild } from "./registry";

async function main() {
  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  if (!owner) throw new Error("GITHUB_REPOSITORY_OWNER is not set");
  /** The tag of the build CI misses, or undefined when it is published. */
  const missingTag = async (platform: Platform, tv: boolean) => {
    const tag = buildTag(platform, tv, fingerprint(platform, tv));
    if (!(await findBuild(owner, tag))) return tag;
    console.log(`${tag} is published`);
  };
  const missing: { platform: Platform; phone?: string; tv?: string }[] = [];
  for (const platform of ["ios", "android"] as const) {
    const phone = await missingTag(platform, false);
    const tv = await missingTag(platform, true);
    if (phone || tv) missing.push({ platform, phone, tv });
  }
  const output = `builds=${JSON.stringify(missing)}\n`;
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, output);
  console.log(output);
}

main();
