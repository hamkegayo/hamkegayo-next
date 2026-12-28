import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 동의 거부·철회 시 브라우저 + DB 유입 경로 삭제 (#336) — 개인정보처리방침 제8조 ②·제12조 ①②

const { mockGetSession, mockRpc, mockToast } = vi.hoisted(() => ({
    mockToast: vi.fn(),
    mockGetSession: vi.fn(),
    mockRpc: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: mockToast } }));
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
import {
    PENDING_CLEAR_KEY,
    retryPendingAttributionClear,
    WITHDRAW_TIMEOUT_MS,
} from "@/lib/attribution-withdraw";
import {
    ATTRIBUTION_STORAGE_KEY,
    PURCHASE_TRACKED_PREFIX,
} from "@/lib/consent";

let store: Map<string, string>;
const reload = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    store = new Map([[ATTRIBUTION_STORAGE_KEY, '{"utm_source":"meta"}']]);
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        get length() {
            return store.size;
        },
        key: (i: number) => [...store.keys()][i] ?? null,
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

    it("결제 전환 기록(접두어 키)을 모두 지우고 다른 키는 남긴다", async () => {
        const keys = ["gtag:pay-1", "fbq:pay-1", "gtag:pay-2"].map(
            (k) => `${PURCHASE_TRACKED_PREFIX}${k}`,
        );
        for (const k of keys) store.set(k, "1");
        store.set("unrelated", "keep");
        await useConsent().reject();
        for (const k of keys) expect(store.has(k)).toBe(false);
        expect(store.get("unrelated")).toBe("keep");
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

describe("삭제 미완료 표시와 재시도", () => {
    const signedIn = (id: string) =>
        mockGetSession.mockResolvedValue({
            data: { session: { user: { id } } },
        });
    const pendingList = () => JSON.parse(store.get(PENDING_CLEAR_KEY) ?? "[]");
    const signedOut = () =>
        mockGetSession.mockResolvedValue({ data: { session: null } });

    it("성공하면 표시가 남지 않고 안내도 없다", async () => {
        await useConsent().reject();
        expect(store.has(PENDING_CLEAR_KEY)).toBe(false);
        expect(mockToast).not.toHaveBeenCalled();
    });

    it("비로그인 거부는 표시를 남기고, 로그인 뒤 재시도해 지운다", async () => {
        signedOut();
        await useConsent().reject();
        await retryPendingAttributionClear();
        expect(mockRpc).not.toHaveBeenCalled();
        expect(store.has(PENDING_CLEAR_KEY)).toBe(true);
        expect(mockToast).not.toHaveBeenCalled();

        signedIn("user-1");
        await retryPendingAttributionClear();
        expect(mockRpc).toHaveBeenCalledOnce();
        expect(store.has(PENDING_CLEAR_KEY)).toBe(false);
    });

    it("실패하면 안내하고 표시를 남기며, 다음 로드에서 성공하면 지운다", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        mockRpc.mockResolvedValueOnce({ error: { message: "boom" } });
        await useConsent().reject();
        expect(mockToast).toHaveBeenCalledOnce();
        expect(pendingList()).toEqual(["user-1"]);

        await retryPendingAttributionClear();
        expect(store.has(PENDING_CLEAR_KEY)).toBe(false);
    });

    it("시간 초과면 안내하고 표시를 남긴다", async () => {
        vi.useFakeTimers();
        mockRpc.mockReturnValue(new Promise(() => {}));
        const pending = useConsent().reject();
        await vi.advanceTimersByTimeAsync(WITHDRAW_TIMEOUT_MS);
        await pending;
        expect(mockToast).toHaveBeenCalledOnce();
        expect(store.has(PENDING_CLEAR_KEY)).toBe(true);
    });

    it("다른 회원이 로그인해도 남의 미완료 요청을 소비하지 않는다", async () => {
        store.set(PENDING_CLEAR_KEY, '["user-1"]');
        signedIn("user-2");
        await retryPendingAttributionClear();
        expect(mockRpc).not.toHaveBeenCalled();
        expect(pendingList()).toEqual(["user-1"]);
    });

    it("뒤의 거부가 앞 회원의 미완료 요청을 덮어쓰지 않는다", async () => {
        store.set(PENDING_CLEAR_KEY, '["user-1"]');
        signedOut();
        await useConsent().reject();
        expect(pendingList()).toEqual(["user-1", "anonymous"]);

        signedIn("user-2");
        await retryPendingAttributionClear();
        expect(mockRpc).toHaveBeenCalledOnce();
        expect(pendingList()).toEqual(["user-1"]);

        signedIn("user-1");
        await retryPendingAttributionClear();
        expect(store.has(PENDING_CLEAR_KEY)).toBe(false);
    });

    it("로그인한 다른 회원의 거부가 성공해도 앞 회원의 요청은 남는다", async () => {
        store.set(PENDING_CLEAR_KEY, '["user-1"]');
        signedIn("user-2");
        await useConsent().reject();
        expect(pendingList()).toEqual(["user-1"]);
    });

    it("표시가 없으면 아무 요청도 하지 않는다", async () => {
        await retryPendingAttributionClear();
        expect(mockGetSession).not.toHaveBeenCalled();
    });
});
