/** Prints the debug builds CI still has to publish, as a job matrix. */
import { appendFileSync } from "node:fs";
import { buildTag, fingerprint, type Platform } from "./fingerprint";
import { findBuild } from "./registry";

async function main() {
  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  if (!owner) throw new Error("GITHUB_REPOSITORY_OWNER is not set");
  const missing: { platform: Platform; tv: string; tag: string }[] = [];
  for (const platform of ["ios", "android"] as const) {
    for (const tv of [false, true]) {
      const tag = buildTag(platform, tv, fingerprint(platform, tv));
      if (await findBuild(owner, tag)) console.log(`${tag} is published`);
      else missing.push({ platform, tv: tv ? "1" : "0", tag });
    }
  }
  const output = `builds=${JSON.stringify(missing)}\n`;
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, output);
  console.log(output);
}

main();
