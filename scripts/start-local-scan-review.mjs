import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const project = new URL("../", import.meta.url);
const hostname = "127.0.0.1";
const port = process.env.SAIRO_LOCAL_SCAN_PORT ?? "3063";

function loopbackApi(destination) {
  try {
    const url = new URL(destination);
    return (
      url.protocol === "http:" &&
      [hostname, "localhost", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/api/:path*"
    );
  } catch {
    return false;
  }
}

async function main() {
  if (process.env.VERCEL || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("로컬 검수 도구는 이 설정으로 실행할 수 없습니다.");
  }

  const manifest = JSON.parse(
    await readFile(new URL(".next/routes-manifest.json", project), "utf8"),
  );
  const rewrites = manifest.rewrites;
  const api = rewrites.afterFiles?.filter(({ source }) => source === "/api/:path*");
  const mockBlocked = rewrites.beforeFiles?.some(
    ({ source, destination }) =>
      source === "/mockServiceWorker.js" && destination === "/__mock-worker-disabled",
  );
  if (!mockBlocked || !api || api.length !== 1 || !loopbackApi(api[0].destination)) {
    throw new Error(
      "모의 API를 끄고 로컬 백엔드에 연결한 빌드만 검수 도구에서 사용할 수 있습니다.",
    );
  }

  console.log(`사무소 대표로 로그인한 뒤 http://${hostname}:${port}/import/scan 에서 검수합니다.`);
  const app = spawn(
    process.execPath,
    [require.resolve("next/dist/bin/next"), "start", "--hostname", hostname, "--port", port],
    { cwd: project, env: { ...process.env, SAIRO_LOCAL_SCAN_PORT: port }, stdio: "inherit" },
  );
  app.once("error", () => {
    process.exitCode = 1;
    console.error("로컬 검수 서버를 시작하지 못했습니다.");
  });
  app.once("exit", (code, signal) => {
    process.exitCode = code ?? (signal === "SIGINT" ? 0 : 1);
  });
}

main().catch((error) => {
  process.exitCode = 1;
  console.error(
    error.code === "ENOENT" ? "먼저 로컬 백엔드용 운영 빌드를 만들어 주세요." : error.message,
  );
});
