import argparse
import shutil
import subprocess
from pathlib import Path


def section(source, start, end):
    if source.count(start) != 1 or source.count(end) != 1:
        raise ValueError(f"승인 FE의 합성 시험 위치를 확인하세요: {start.strip()}")
    return start + source.split(start, 1)[1].split(end, 1)[0]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("frontend", type=Path)
    parser.add_argument("frontend_sha")
    args = parser.parse_args()
    frontend = args.frontend.resolve()
    tools = Path(__file__).resolve().parent
    pinned = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=frontend, text=True).strip()
    if pinned != args.frontend_sha:
        raise ValueError("검증 대상 FE SHA가 다릅니다.")

    starter = (frontend / "e2e-real/browser-scale.spec.ts").read_text(encoding="utf-8")
    seed_boundary = "\nasync function measure("
    if starter.count(seed_boundary) != 1:
        raise ValueError("승인 FE의 합성 대량 데이터 생성 위치를 확인하세요.")
    # 기존 실제 규모 시험과 동일한 시드 함수와 시험 환경 확인을 사용한다.
    seed = starter.split(seed_boundary, 1)[0]
    home = (frontend / "e2e-real/home-visit-limit.spec.ts").read_text(encoding="utf-8")
    home_fixture = section(home, "const seeded = {", "\nfunction evidence(")
    home_fixture += section(home, "function ids(", "\nfunction byContractOrder(")
    home_fixture += section(home, "function seedVisits(", "\nfunction cleanupVisits(")
    workload = (tools / "g10-real.ts.in").read_text(encoding="utf-8")
    (frontend / "e2e-real/g10-browser.spec.ts").write_text(seed + "\n" + home_fixture + "\n" + workload, encoding="utf-8")
    shutil.copyfile(tools / "browser-g10.cjs", frontend / "e2e-real/g10-browser.cjs")

    original_runner = (frontend / "scripts/launch-trial-real-ci.sh").read_text(encoding="utf-8")
    old = "run_browser_specs e2e-real/browser-scale.spec.ts || status=$?"
    new = "run_browser_specs e2e-real/g10-browser.spec.ts || status=$?"
    if original_runner.count(old) != 1:
        raise ValueError("승인 FE의 대량 시험 실행 위치를 확인하세요.")
    (frontend / "scripts/g10-browser-ci.sh").write_text(original_runner.replace(old, new, 1), encoding="utf-8")


if __name__ == "__main__":
    main()
