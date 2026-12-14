import { beforeEach, describe, expect, it, vi } from "vitest";

const { m, stub } = vi.hoisted(() => ({
  stub: (tag: string) => (props: Record<string, unknown>) => ({ type: tag, props }),
  m: {
    pushes: [] as string[],
    fetches: [] as string[],
    stats: undefined as unknown,
    store: new Map<string, string>(),
    storageFails: false,
  },
}));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...(await import("./support/hooks")).hooks,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (to: string) => void m.pushes.push(to) }) }));
vi.mock("@/components/account-select", () => ({ default: stub("account-select") }));

import { createElement } from "react";
import { mount } from "./support/hooks";
import ImportPage from "../app/(dashboard)/campaigns/import/page";
import { IMPORT_ACCOUNT_KEY, IMPORT_QUEUE_KEY, importRowsFromCsv } from "../lib/import-queue";

vi.stubGlobal("window", {
  localStorage: {
    setItem: (k: string, v: string) => {
      if (m.storageFails) throw new Error("QuotaExceeded");
      m.store.set(k, v);
    },
    removeItem: (k: string) => void m.store.delete(k),
    getItem: (k: string) => m.store.get(k) ?? null,
  },
});
vi.stubGlobal("fetch", async (url: string) => {
  m.fetches.push(url);
  if (m.stats instanceof Error) throw m.stats;
  return { json: async () => m.stats };
});

const accounts = [
  { id: "a1", username: "one", instagramId: "ig1" },
  { id: "a2", username: "two", instagramId: "ig2" },
];

beforeEach(() => {
  m.pushes = [];
  m.fetches = [];
  m.store.clear();
  m.storageFails = false;
  m.stats = { success: true, data: { instagramAccounts: accounts } };
});

const open = () => mount(() => createElement(ImportPage));
const textarea = (p: Awaited<ReturnType<typeof open>>) => p.one((n) => n.tag === "textarea", "textarea");
const staged = () => JSON.parse(m.store.get(IMPORT_QUEUE_KEY) ?? "null");

async function importCsv(csv: string) {
  const p = await open();
  await p.change(textarea(p), csv);
  await p.click(p.byText("button", "Review and import"));
  return p;
}

describe("import campaigns page", () => {
  it("renders the form with an account picker when there are several accounts", async () => {
    const p = await open();
    expect(m.fetches).toEqual(["/api/dashboard/stats"]);
    expect(p.html).toMatchSnapshot();
    const picker = p.one((n) => n.tag === "account-select", "picker");
    expect(picker.props).toMatchObject({ accounts, value: "a1", includeAll: false, label: "Account" });
  });

  it("hides the picker for one account, none, a refusal or a failed load", async () => {
    for (const stats of [
      { success: true, data: { instagramAccounts: [accounts[0]] } },
      { success: true, data: {} },
      { success: false },
      new Error("offline"),
    ]) {
      m.stats = stats;
      const p = await open();
      expect(p.find((n) => n.tag === "account-select")).toHaveLength(0);
    }
  });

  it("fills the sample and imports it", async () => {
    const p = await open();
    await p.click(p.byText("button", "Fill with a sample"));
    const sample = textarea(p).props.value;
    expect(sample).toBe(textarea(p).props.placeholder);
    await p.click(p.byText("button", "Review and import"));
    expect(staged()).toMatchSnapshot();
    expect(m.store.get(IMPORT_ACCOUNT_KEY)).toBe("a1");
    expect(m.pushes).toEqual(["/campaigns/new"]);
  });

  it("stages the chosen account", async () => {
    const p = await open();
    await p.act(() => (p.one((n) => n.tag === "account-select", "picker").props.onChange as (v: string) => void)("a2"));
    await p.change(textarea(p), "keywords,dm_message\nhi,yo");
    await p.click(p.byText("button", "Review and import"));
    expect(m.store.get(IMPORT_ACCOUNT_KEY)).toBe("a2");
  });

  it("splits keywords on commas and semicolons, keeps ten, and reads the message column too", async () => {
    await importCsv('name,keywords,message\n" Launch ","a; b,c;;d,e,f,g,h,i,j,k,l"," hey {link} "');
    expect(staged()).toEqual([
      {
        name: "Launch",
        keywords: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"],
        dmMessage: "hey {link}",
        publicReply: "",
        trackedUrl: "",
        openingDmMessage: "",
        openingDmButtonLabel: "",
      },
    ]);
  });

  it("prefers dm_message over message", async () => {
    await importCsv("keywords,dm_message,message\nx,first,second");
    expect(staged()[0].dmMessage).toBe("first");
  });

  it("refuses an empty paste", async () => {
    const p = await importCsv("keywords,dm_message");
    expect(p.html).toContain("Paste a CSV with a header row and at least one campaign.");
    expect(m.store.size).toBe(0);
    expect(m.pushes).toEqual([]);
  });

  it("names the first row missing keywords or a message, and stages nothing", async () => {
    const p = await importCsv("keywords,dm_message\nok,fine\n ; ,msg\nx,");
    expect(p.html).toContain("Row 2 is missing keywords or a message.");
    expect(m.store.size).toBe(0);
    const p2 = await importCsv("keywords,dm_message\nok,fine\nx,");
    expect(p2.html).toContain("Row 2 is missing keywords or a message.");
  });

  it("clears the last error on the next try", async () => {
    const p = await importCsv("keywords,dm_message");
    await p.change(textarea(p), "keywords,dm_message\nx,y");
    await p.click(p.byText("button", "Review and import"));
    expect(p.html).not.toContain("at least one campaign.");
  });

  it("says so when the browser can't store the import", async () => {
    m.storageFails = true;
    const p = await importCsv("keywords,dm_message\nx,y");
    expect(p.html).toContain("Could not stage the import in this browser.");
    expect(m.pushes).toEqual([]);
  });

  it("cancels back to the campaigns list", async () => {
    const p = await open();
    await p.click(p.byText("button", "Cancel"));
    expect(m.pushes).toEqual(["/campaigns"]);
  });

  it("labels the CSV box, and the account heading is no longer a label for nothing", async () => {
    const p = await open();
    expect(p.byText("label", "CSV").props.htmlFor).toBe(textarea(p).props.id);
    expect(p.byText("p", "Instagram account")).toBeTruthy();
  });

  it("drops an account left by an abandoned import when none is chosen now", async () => {
    m.stats = { success: true, data: { instagramAccounts: [] } };
    m.store.set(IMPORT_ACCOUNT_KEY, "old");
    await importCsv("keywords,dm_message\nx,y");
    expect(m.store.has(IMPORT_ACCOUNT_KEY)).toBe(false);
    expect(m.pushes).toEqual(["/campaigns/new"]);
  });
});

describe("importRowsFromCsv", () => {
  it("keeps an empty dm_message cell rather than reading message", () => {
    expect(importRowsFromCsv("keywords,dm_message,message\nx,,second")).toEqual({
      error: "Row 1 is missing keywords or a message.",
    });
  });
});

