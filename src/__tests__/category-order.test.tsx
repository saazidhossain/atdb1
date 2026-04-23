import { render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type React from "react";
import { CATEGORIES, getOrderedCategories } from "@/lib/atdb-data";
import { I18nProvider } from "@/lib/i18n";
import { CartProvider } from "@/lib/cart";
import { Index } from "@/routes/index";
import { EquipmentIndex } from "@/routes/equipment.index";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: unknown) => config,
  Link: ({ children, to, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to?: string }) => <a href={to} {...props}>{children}</a>,
}));

vi.mock("framer-motion", async () => {
  return {
    motion: new Proxy({}, { get: () => ({ children, ...props }: React.HTMLAttributes<HTMLElement>) => <div {...props}>{children}</div> }),
    useScroll: () => ({ scrollY: 0 }),
    useTransform: () => undefined,
  };
});

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <I18nProvider>
      <CartProvider>{ui}</CartProvider>
    </I18nProvider>,
  );
}

function firstCategoryName(testId: string): string {
  const firstLink = within(screen.getByTestId(testId)).getAllByRole("link")[0];
  return within(firstLink).getByRole("heading", { name: /road rollers|mobile cranes|excavators|loaders|support equipment/i }).textContent ?? "";
}

describe("category ordering", () => {
  it("orders known categories by CATEGORY_ORDER and appends missing slugs alphabetically", () => {
    const ordered = getOrderedCategories({
      ...CATEGORIES,
      attachments: { ...CATEGORIES.support, slug: "attachments" },
    });

    expect(ordered.map((category) => category.slug)).toEqual([
      "rollers",
      "cranes",
      "excavators",
      "loaders",
      "support",
      "attachments",
    ]);
  });

  it("renders Road Rollers first on the Home category grid", () => {
    renderWithProviders(<Index />);

    expect(firstCategoryName("home-category-grid")).toBe("Road Rollers");
  });

  it("renders Road Rollers first on the Equipment category grid", () => {
    renderWithProviders(<EquipmentIndex />);

    expect(firstCategoryName("equipment-category-grid")).toBe("Road Rollers");
  });
});