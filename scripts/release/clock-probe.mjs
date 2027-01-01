// 진단 전용. 병합하지 않는다. 빌드 서버에서 바깥 시계가 어떤 상태로 답하는지만 적는다.
for (const url of ["https://api.github.com/", "https://vercel.com/", "https://github.com/"]) {
  for (let turn = 1; turn <= 3; turn += 1) {
    try {
      const response = await fetch(url, {
        method: "HEAD",
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      const left = response.headers.get("x-ratelimit-remaining") ?? "-";
      const skew = Date.parse(response.headers.get("date") ?? "") - Date.now();
      console.log(`[clock-probe] ${url} ${response.status} left=${left} skewMs=${skew}`);
    } catch (error) {
      console.log(`[clock-probe] ${url} ${error?.name}`);
    }
  }
}
