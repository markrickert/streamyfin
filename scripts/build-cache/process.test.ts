import { defaultRun } from "./process";

describe("defaultRun", () => {
  it("reports a child that outlives its timeout as a failure even when it exits 0", () => {
    const result = defaultRun(
      process.execPath,
      [
        "-e",
        "process.on('SIGTERM',()=>process.exit(0));console.log('late');setTimeout(()=>{},10000)",
      ],
      { env: process.env, timeout: 300 },
    );

    expect(result.status).not.toBe(0);
  });

  it("returns the status of a child that finishes in time", () => {
    const result = defaultRun(process.execPath, ["-e", "console.log('ok')"], {
      env: process.env,
      timeout: 10_000,
    });

    expect(result).toMatchObject({ status: 0, stdout: "ok\n" });
  });
});
