import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 동의 거부·철회 시 브라우저 + DB 유입 경로 삭제 (#336) — 개인정보처리방침 제8조 ②·제12조 ①②

const { mockGetSession, mockRpc } = vi.hoisted(() => ({
    mockGetSession: vi.fn(),
    mockRpc: vi.fn(),
}));

vi.mock("@/utils/supabase/client", () => ({
    createClient: () => ({
        auth: { getSession: mockGetSession },
        rpc: mockRpc,
    }),
}));
// 훅을 렌더러 없이 호출한다
vi.mock("react", () => ({
    useSyncExternalStore: (
        subscribe: (cb: () => void) => () => void,
        getSnapshot: () => unknown,
    ) => {
        subscribe(() => {})();
        return getSnapshot();
    },
}));

import { useConsent } from "@/hooks/use-consent";
import { WITHDRAW_TIMEOUT_MS } from "@/lib/attribution-withdraw";
import { ATTRIBUTION_STORAGE_KEY } from "@/lib/consent";

let store: Map<string, string>;
const reload = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    store = new Map([[ATTRIBUTION_STORAGE_KEY, '{"utm_source":"meta"}']]);
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal("window", { location: { reload } });
    mockGetSession.mockResolvedValue({
        data: { session: { user: { id: "user-1" } } },
    });
    mockRpc.mockResolvedValue({ error: null });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("동의 거부·철회", () => {
    it("브라우저 저장분을 지우고 로그인 회원의 예약 값도 지운다", async () => {
        await useConsent().reject();
        expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(false);
        expect(mockRpc).toHaveBeenCalledWith(
            "clear_my_reservation_attribution",
        );
    });

    it("철회(granted→denied)는 DB 삭제가 끝난 뒤에 새로고침한다", async () => {
        let done!: (v: { error: null }) => void;
        mockRpc.mockReturnValue(new Promise((r) => (done = r)));
        useConsent().accept();
        const pending = useConsent().reject();
        await vi.waitFor(() => expect(mockRpc).toHaveBeenCalled());
        expect(reload).not.toHaveBeenCalled();
        done({ error: null });
        await pending;
        expect(reload).toHaveBeenCalledOnce();
    });

    it("비로그인이면 RPC 없이 조용히 건너뛴다", async () => {
        mockGetSession.mockResolvedValue({ data: { session: null } });
        const error = vi.spyOn(console, "error");
        await useConsent().reject();
        expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(false);
        expect(mockRpc).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
    });

    it("삭제 요청이 실패하거나 응답이 없어도 거부는 끝난다", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        mockRpc.mockRejectedValue(new Error("network"));
        await expect(useConsent().reject()).resolves.toBeUndefined();

        vi.useFakeTimers();
        mockRpc.mockReturnValue(new Promise(() => {}));
        const pending = useConsent().reject();
        await vi.advanceTimersByTimeAsync(WITHDRAW_TIMEOUT_MS);
        await expect(pending).resolves.toBeUndefined();
    });
});
