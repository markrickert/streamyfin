import { downloadProgress } from "./report";

it("reports a transfer of unknown length at two-second intervals and on completion", () => {
  let time = 0;
  const lines: string[] = [];
  const progress = downloadProgress(
    0,
    (line) => lines.push(line),
    () => time,
  );
  time = 1999;
  progress.update(10);
  time = 2000;
  progress.update(20);
  time = 2100;
  progress.update(21);
  time = 3000;
  progress.finish();
  expect(lines).toEqual([
    "downloaded 20 B (total unknown)",
    "downloaded 21 B (total unknown) in 3.0 s (7 B/s)",
  ]);
});
