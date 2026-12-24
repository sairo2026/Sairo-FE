"use client";

import { DEMO_IMPORT_LIMIT_NOTICE } from "./import-engine/limit";
import { DEMO_TEST_GROUPS } from "./import-engine/test-files";

/**
 * 시연 전용 '시험 자료 내려받기'. 자료 이전 화면에서 합성 시험 파일을 받아 그대로 올려 볼 수 있다.
 * 시연 빌드에서만 불러오며 운영 화면에는 나오지 않는다. 모든 값은 합성이다.
 */
export default function DemoTestDataPanel() {
  return (
    <section
      aria-label="시연 시험 자료"
      data-demo-test-data="true"
      className="flex flex-col gap-3 rounded-control border border-line bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <p className="text-caption font-semibold text-ink">시연용 시험 자료 내려받기</p>
        <p className="text-caption text-ink-2">
          실제 고객·매물이 아닌 합성 자료입니다. 받은 파일을 아래에서 그대로 올려 열 연결, 미리보기,
          이전, 실패한 줄 처리까지 시험할 수 있습니다. 결과는 이 시연 화면 안에서만 바뀌고 실제
          서버와 연결되지 않습니다.
        </p>
        <p
          role="note"
          data-demo-import-limit="true"
          className="rounded-control bg-status-warning-bg px-3 py-2 text-caption font-semibold text-status-warning-text"
        >
          {DEMO_IMPORT_LIMIT_NOTICE}
        </p>
      </div>
      {DEMO_TEST_GROUPS.map((group) => (
        <details key={group.title} className="rounded-control border border-line bg-white p-3">
          <summary className="cursor-pointer text-caption font-semibold text-ink">
            {group.title}
          </summary>
          {group.note ? <p className="mt-2 text-caption text-ink-2">{group.note}</p> : null}
          <ul className="mt-2 flex flex-col gap-3">
            {group.files.map((item) => (
              <li key={item.file} className="flex flex-col gap-1 border-t border-line pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-caption font-semibold text-ink">
                    {item.title} · 자료 종류 {item.target}
                  </span>
                  <a
                    href={`/demo-test-data/${item.file}`}
                    download={item.file}
                    className="text-caption font-semibold text-primary hover:underline"
                  >
                    {item.file} 내려받기
                  </a>
                </div>
                <p className="text-caption text-ink">기대 결과: {item.expected}</p>
                <p className="text-caption text-ink-2">
                  {item.after ? `먼저 ${item.after}를 같은 원본 시스템 이름으로 이전하세요. ` : ""}
                  {item.how}
                </p>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}
