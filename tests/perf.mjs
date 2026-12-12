// Times a render and a selection move with 8,000 tiles (MUI-034):
// node tests/perf.mjs
import { chrome, run, serve } from "./harness.mjs";

const binary = await chrome();
const server = await serve();
try {
  const url = `http://127.0.0.1:${server.address().port}/tests/browser/perf.html`;
  console.log(await run(binary, url, 'document.getElementById("result").textContent'));
} finally {
  server.close();
}
