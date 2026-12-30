/**
 * Fails CI when the build it just published cannot be downloaded without signing
 * in: developers would compile, and CI would publish it again on every run.
 */
import { findBuild } from "./registry";

async function main() {
  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  const [tag] = process.argv.slice(2);
  if (!owner || !tag) throw new Error("an owner and a tag are needed");
  if (!(await findBuild(owner, tag)))
    throw new Error(
      `${tag} needs a sign-in to download. Make the package public in its settings.`,
    );
  console.log(`${tag} downloads without signing in`);
}

main();
