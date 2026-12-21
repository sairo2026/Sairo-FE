// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_CHANNEL_NAME,
  SESSION_STORAGE_KEY,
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
