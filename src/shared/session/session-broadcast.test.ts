// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_CHANNEL_NAME,
  SESSION_STORAGE_KEY,
  announceDetectedSignIn,
  announceSessionChange,
  subscribeSessionChanges,
} from "./session-broadcast";

const OTHER_TAB = { source: "other-tab", at: 1 };
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function subscribe(listener: Parameters<typeof subscribeSessionChanges>[0]) {
  cleanups.push(subscribeSessionChanges(listener));
}

function otherTabChannel(): BroadcastChannel {
  const channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
  cleanups.push(() => channel.close());
  return channel;
}

describe("다른 탭 로그인·로그아웃 알림", () => {
  it("다른 탭이 보낸 로그아웃 알림을 받는다", async () => {
    const listener = vi.fn();
    subscribe(listener);
    otherTabChannel().postMessage({ type: "signed-out", scope: "member", ...OTHER_TAB });
    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({ type: "signed-out", scope: "member" }),
    );
  });

  it("이 탭이 보낸 알림은 다른 탭에만 전달하고 이 탭은 다시 받지 않는다", async () => {
    const listener = vi.fn();
    subscribe(listener);
    const received = vi.fn();
    otherTabChannel().onmessage = (event: MessageEvent) => received(event.data);

    announceSessionChange({ type: "signed-in", scope: "operator" });

    await vi.waitFor(() =>
      expect(received).toHaveBeenCalledWith(
        expect.objectContaining({ type: "signed-in", scope: "operator" }),
      ),
    );
    expect(listener).not.toHaveBeenCalled();
  });

  it("모양이 다른 메시지는 무시한다", async () => {
    const listener = vi.fn();
    subscribe(listener);
    const channel = otherTabChannel();
    channel.postMessage({ type: "unknown", scope: "member", ...OTHER_TAB });
    channel.postMessage({ type: "signed-out", scope: "guest", ...OTHER_TAB });
    channel.postMessage("signed-out");
    channel.postMessage({ type: "signed-out", scope: "operator", ...OTHER_TAB });
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    expect(listener).toHaveBeenCalledWith({ type: "signed-out", scope: "operator" });
  });

  it("BroadcastChannel이 없으면 storage 이벤트로 주고받는다", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const listener = vi.fn();
    subscribe(listener);

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SESSION_STORAGE_KEY,
        newValue: JSON.stringify({ type: "signed-out", scope: "member", ...OTHER_TAB }),
      }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: SESSION_STORAGE_KEY, newValue: null }));
    window.dispatchEvent(
      new StorageEvent("storage", { key: SESSION_STORAGE_KEY, newValue: "{not json" }),
    );
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "other-key",
        newValue: JSON.stringify({ type: "signed-out", scope: "member", ...OTHER_TAB }),
      }),
    );

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ type: "signed-out", scope: "member" });
  });

  it("BroadcastChannel이 없으면 매번 다른 값을 저장소에 썼다가 바로 지워 다른 탭에 알린다", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const values = new Map<string, string>();
    const storage = {
      setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
      removeItem: vi.fn((key: string) => void values.delete(key)),
    };
    vi.spyOn(window, "localStorage", "get").mockReturnValue(storage as unknown as Storage);

    announceSessionChange({ type: "signed-out", scope: "member" });

    expect(storage.setItem).toHaveBeenCalledWith(SESSION_STORAGE_KEY, expect.any(String));
    const written = JSON.parse(storage.setItem.mock.calls[0]?.[1] ?? "{}") as Record<
      string,
      unknown
    >;
    expect(written).toMatchObject({ type: "signed-out", scope: "member" });
    expect(typeof written.source).toBe("string");
    expect(storage.removeItem).toHaveBeenCalledWith(SESSION_STORAGE_KEY);
    expect(values.has(SESSION_STORAGE_KEY)).toBe(false);
  });

  it("저장소를 쓸 수 없어도 오류 없이 넘어간다", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => announceSessionChange({ type: "signed-out", scope: "member" })).not.toThrow();
  });
});

describe("앱 회원 세션 알림", () => {
  function trackLocalWrites() {
    const values = new Map<string, string>();
    const setItem = vi.fn((key: string, value: string) => void values.set(key, value));
    const storage: Storage = {
      setItem,
      getItem: (key) => values.get(key) ?? null,
      removeItem: (key) => void values.delete(key),
      get length() {
        return values.size;
      },
      clear: () => values.clear(),
      key: (index) => Array.from(values.keys())[index] ?? null,
    };
    vi.spyOn(window, "localStorage", "get").mockReturnValue(storage);
    return setItem;
  }

  it.each(["signed-out", "signed-in"] as const)(
    "저장소까지 막혀도 같은 문서 앱에 %s만 동기 전달한다",
    (type) => {
      vi.stubGlobal("BroadcastChannel", undefined);
      vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
        throw new Error("blocked");
      });
      const sessionChanged = vi.fn();
      vi.stubGlobal("__sairoShell", { sessionChanged });
      announceSessionChange({ scope: "member", type });
      expect(sessionChanged.mock.calls).toEqual([[type]]);
    },
  );
  it("현재 회원을 감지한 로그인만 전달하고 운영자 소식은 제외한다", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const sessionChanged = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionChanged });
    announceDetectedSignIn("operator");
    announceSessionChange({ scope: "operator", type: "signed-out" });
    announceDetectedSignIn("member");
    expect(sessionChanged.mock.calls).toEqual([["signed-in"]]);
  });
  it("채널 전송이 성공하면 닫기에 실패해도 앱이나 저장소로 다시 보내지 않는다", () => {
    const sessionChanged = vi.fn();
    const post = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionChanged });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage = post;
        close() {
          throw new Error("closed");
        }
      },
    );
    const written = trackLocalWrites();
    announceSessionChange({ scope: "member", type: "signed-out" });
    expect(post).toHaveBeenCalledTimes(1);
    expect(sessionChanged).not.toHaveBeenCalled();
    expect(written).not.toHaveBeenCalledWith(SESSION_STORAGE_KEY, expect.anything());
  });
  it("채널 생성 거절 시 앱과 다른 탭 알림이 유지된다", () => {
    const sessionChanged = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionChanged });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          throw new Error("unsupported");
        }
      },
    );
    const listener = vi.fn();
    subscribe(listener);
    const written = trackLocalWrites();
    announceSessionChange({ scope: "member", type: "signed-out" });
    expect(written).toHaveBeenCalledWith(SESSION_STORAGE_KEY, expect.any(String));
    expect(sessionChanged.mock.calls).toEqual([["signed-out"]]);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SESSION_STORAGE_KEY,
        newValue: JSON.stringify({ type: "signed-out", scope: "member", ...OTHER_TAB }),
      }),
    );
    expect(listener).toHaveBeenCalledExactlyOnceWith({ scope: "member", type: "signed-out" });
  });
  it("다른 탭에서 전송만 실패하면 채널 수신 가능한 탭도 저장소 알림을 처리한다", () => {
    const listener = vi.fn();
    subscribe(listener);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SESSION_STORAGE_KEY,
        newValue: JSON.stringify({ type: "signed-in", scope: "member", ...OTHER_TAB }),
      }),
    );
    expect(listener).toHaveBeenCalledExactlyOnceWith({ scope: "member", type: "signed-in" });
  });
  it("받는 탭에서만 채널이 막힌 경우에도 로그인 알림을 한 번 받는다", () => {
    const written = trackLocalWrites();
    const fallback = vi.fn(),
      normal = vi.fn();
    const workingChannel = BroadcastChannel;
    vi.stubGlobal("BroadcastChannel", undefined);
    subscribe(fallback);
    vi.stubGlobal("BroadcastChannel", workingChannel);
    subscribe(normal);
    announceSessionChange({ scope: "member", type: "signed-in" });
    for (const [key, value] of written.mock.calls) {
      if (!key.startsWith(SESSION_STORAGE_KEY)) continue;
      const message = { ...JSON.parse(value), source: OTHER_TAB.source };
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: JSON.stringify(message) }));
    }
    expect(fallback).toHaveBeenCalledExactlyOnceWith({ scope: "member", type: "signed-in" });
    expect(normal).not.toHaveBeenCalled();
  });

  it("채널 전송과 앱 통로가 모두 실패해도 다른 탭에 보내고 채널을 닫는다", () => {
    const close = vi.fn();
    const sessionChanged = vi.fn(() => {
      throw new Error("closed");
    });
    vi.stubGlobal("__sairoShell", { sessionChanged });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {
          throw new Error("post failed");
        }
        close = close;
      },
    );
    const written = trackLocalWrites();
    announceSessionChange({ scope: "member", type: "signed-out" });
    expect(sessionChanged.mock.calls).toEqual([["signed-out"]]);
    expect(close).toHaveBeenCalledOnce();
    expect(written).toHaveBeenCalledWith(SESSION_STORAGE_KEY, expect.any(String));
  });
});
