const INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const VOWELS = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const FINALS = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
/** 두 번에 나누어 입력하는 낱자. 조합 중에는 앞 낱자만 먼저 보인다. */
const COMPOUNDS: Record<string, string> = {
  ㄳ: "ㄱㅅ",
  ㄵ: "ㄴㅈ",
  ㄶ: "ㄴㅎ",
  ㄺ: "ㄹㄱ",
  ㄻ: "ㄹㅁ",
  ㄼ: "ㄹㅂ",
  ㄽ: "ㄹㅅ",
  ㄾ: "ㄹㅌ",
  ㄿ: "ㄹㅍ",
  ㅀ: "ㄹㅎ",
  ㅄ: "ㅂㅅ",
  ㅘ: "ㅗㅏ",
  ㅙ: "ㅗㅐ",
  ㅚ: "ㅗㅣ",
  ㅝ: "ㅜㅓ",
  ㅞ: "ㅜㅔ",
  ㅟ: "ㅜㅣ",
  ㅢ: "ㅡㅣ",
};

function typedJamo(text: string): string {
  let result = "";
  for (const char of text) {
    const code = char.charCodeAt(0) - 0xac00;
    const parts =
      code >= 0 && code < 11172
        ? [
            INITIALS.charAt(Math.floor(code / 588)),
            VOWELS.charAt(Math.floor((code % 588) / 28)),
            FINALS.charAt(code % 28).trim(),
          ]
        : [char];
    for (const part of parts) result += COMPOUNDS[part] ?? part;
  }
  return result;
}

/**
 * 한글을 입력한 낱자 순서로 견주어 포함하는지 본다. 이름을 치는 도중의 "기"나 "이한"도 "김민수", "이하나"와 이어지므로
 * 글자를 조합하는 동안 맞는 후보가 사라졌다가 다시 나타나지 않는다.
 */
export function includesHangul(text: string, query: string): boolean {
  return typedJamo(text).includes(typedJamo(query));
}
