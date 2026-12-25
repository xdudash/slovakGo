import { beforeEach, describe, expect, it, vi } from "vitest";

const plugin = {
  state: { status: "notDetermined", active: false, configured: true },
  afterPrompt: { status: "authorized", active: true, configured: true },
  logged: [] as Array<{ name: string; params?: Record<string, string | number> }>,
};

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({
    status: async () => ({ ...plugin.state }),
    requestTracking: async () => { plugin.state = { ...plugin.afterPrompt }; return { ...plugin.state }; },
    logEvent: async (event: { name: string; params?: Record<string, string | number> }) => {
      if (!plugin.state.active) return { logged: false };
      plugin.logged.push(event);
      return { logged: true };
    },
  }),
}));

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("native Meta app events", () => {
  beforeEach(() => {
    vi.resetModules();
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => store.clear(),
    });
    plugin.state = { status: "notDetermined", active: false, configured: true };
    plugin.afterPrompt = { status: "authorized", active: true, configured: true };
    plugin.logged = [];
  });

  it("holds events until tracking is allowed, then sends them once with Meta's standard names", async () => {
    const { trackNativeMeta, askTrackingOnce } = await import("./nativeMeta");
    trackNativeMeta("CompleteRegistration", { content_name: "SlovakGO account", status: true }, "registration:u1");
    await settle();
    expect(plugin.logged).toEqual([]);

    await askTrackingOnce();
    expect(plugin.logged).toEqual([
      { name: "fb_mobile_complete_registration", params: { content_name: "SlovakGO account", status: 1 } },
    ]);

    trackNativeMeta("CompleteRegistration", {}, "registration:u1");
    trackNativeMeta("FirstLessonComplete", {}, "first-lesson:u1");
    await settle(); await settle();
    expect(plugin.logged.map((e) => e.name)).toEqual(["fb_mobile_complete_registration", "FirstLessonComplete"]);
  });

  it("drops waiting events when tracking is declined, and asks only once", async () => {
    plugin.afterPrompt = { status: "denied", active: false, configured: true };
    const { trackNativeMeta, askTrackingOnce } = await import("./nativeMeta");
    trackNativeMeta("OnboardingComplete", {}, "onboarding:u1");
    await settle();
    await askTrackingOnce();
    expect(plugin.logged).toEqual([]);
    expect(localStorage.getItem("slovakgo.meta-app-pending.v1")).toBe("[]");

    plugin.state = { status: "notDetermined", active: false, configured: true };
    await askTrackingOnce();
    expect(plugin.state.status).toBe("notDetermined"); // second call never reached the prompt
  });

  it("does nothing in a build without Meta configured", async () => {
    plugin.state = { status: "notDetermined", active: false, configured: false };
    const { trackNativeMeta, askTrackingOnce } = await import("./nativeMeta");
    trackNativeMeta("CompleteRegistration", {}, "registration:u2");
    await settle();
    await askTrackingOnce();
    expect(localStorage.getItem("slovakgo.meta-app-pending.v1")).toBeNull();
    expect(localStorage.getItem("slovakgo.meta-att-asked.v1")).toBeNull();
  });
});
