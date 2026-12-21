import { cn } from "@/shared/lib/cn";
import { toTelHref } from "@/shared/lib/phone";

/**
 * 직원 화면의 '전화' 연결. 번호가 없거나 전화번호 형식이 아니면 아무것도 그리지 않는다.
 * 모바일은 눌러 걸기 쉬운 44px 보조 버튼으로, 데스크톱은 눈에 덜 띄는 보조 링크로 보인다.
 * 번호를 화면에 새로 늘어놓지 않도록 보이는 글자는 '전화'뿐이고, 대상 이름은 접근성 이름에만 담는다.
 */
export function CallLink({
  phone,
  name,
  via,
  className,
}: {
  phone: string | null | undefined;
  /** 접근성 이름에 쓰는 통화 대상 이름. 없으면 '전화 걸기'로 읽힌다. */
  name?: string | null;
  /** 같은 대상의 번호가 둘 이상일 때 구분하는 말. 예: '보조 연락처'. */
  via?: string;
  className?: string;
}) {
  const href = toTelHref(phone);
  if (!href) return null;
  const target = name?.trim();
  const label = target ? `${target}님께 ${via ? `${via}로 ` : ""}전화` : "전화 걸기";
  return (
    <a
      href={href}
      aria-label={label}
      className={cn(
        "inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-control border border-primary bg-primary-soft px-4 text-caption font-semibold text-primary clickable-link",
        "sm:h-8 sm:min-w-0 sm:border-transparent sm:bg-transparent sm:px-1.5 sm:underline sm:underline-offset-4",
        className,
      )}
    >
      전화
    </a>
  );
}
