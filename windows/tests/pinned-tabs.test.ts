import { describe, expect, it } from "vitest";
import { pinnedFirst, pinnedRestore, setPinnedPath } from "@/entities/workspace/lib/pinned-tabs";

describe("pinned tabs", () => {
  it("reopens only the open tabs that are pinned, in the order they were open", () => {
    expect(pinnedRestore(["/r/a", "/r/b", "/r/c"], ["/r/c", "/r/a", "/r/gone"])).toEqual({ restore: ["/r/a", "/r/c"], pinned: ["/r/c", "/r/a", "/r/gone"] });
  });

  it("pins every saved tab the first time, so an update loses none", () => {
    expect(pinnedRestore(["/r/a", "/r/b"], null)).toEqual({ restore: ["/r/a", "/r/b"], pinned: ["/r/a", "/r/b"] });
  });

  it("reopens nothing that was not pinned", () => {
    expect(pinnedRestore(["/r/a"], []).restore).toEqual([]);
  });

  it("adds and removes a path once", () => {
    expect(setPinnedPath(["/r/a"], "/r/b", true)).toEqual(["/r/a", "/r/b"]);
    expect(setPinnedPath(["/r/a", "/r/b"], "/r/a", true)).toEqual(["/r/b", "/r/a"]);
    expect(setPinnedPath(["/r/a", "/r/b"], "/r/a", false)).toEqual(["/r/b"]);
  });

  it("moves pinned tabs to the front and keeps both groups' order", () => {
    const tabs = ["a", "b", "c", "d"];
    expect(pinnedFirst(tabs, (tab) => tab === "c" || tab === "d")).toEqual(["c", "d", "a", "b"]);
    expect(pinnedFirst(tabs, (tab) => tab === "a")).toBe(tabs);
  });
});
