import type { PublicConfig, StoreCategory } from "@/lib/store-core";
import type { Product } from "@/lib/types";

/*
 * One-time catalogue update from the client's final product list (Krust-Product-List.xlsx, Dec 2026).
 * Applied once by getConfig (see store.ts); the catalogue before the update is backed up first.
 *  - Products in the list are shown, in the list's order, with its names, categories, sizes and prices.
 *    Existing products are updated in place (same id), so photos and order history stay.
 *  - Products not in the list are hidden, never deleted. Hampers are not touched.
 *  - Sizes the list leaves unspecified are empty. Everything is eggless.
 *  - GST (Sep 2025 revision): plain bread 0%, other bakery products 5%.
 */

export const CATALOG_UPDATE_ID = "catalog-2026-12-product-list";

/** [category, name, [[size, price], …], gst %, id of the product already on the site or null] */
type Row = [string, string, Array<[string, number]>, number, string | null];
const ROWS: Row[] = [
  ["Cookies", "Hyderabad Osmania", [["250g", 79]], 5, "p-18"],
  ["Cookies", "Madras Butter", [["250g", 79]], 5, "p-19"],
  ["Cookies", "Punjabi Atta", [["250g", 79]], 5, "p-20"],
  ["Cookies", "Almond Biscotti", [["150g", 130]], 5, null],
  ["Cookies", "Almond Wheat Fingers", [["200g", 120]], 5, null],
  ["Cookies", "Hazelnut Biscotti", [["150g", 150]], 5, null],
  ["Cookies", "Pistachio Biscotti", [["150g", 150]], 5, null],
  ["Cookies", "Anzac Cookies", [["200g", 130]], 5, "p-34"],
  ["Cookies", "Baklava Cookies", [["200g", 130]], 5, "p-38"],
  ["Cookies", "Butter Salt Cookies", [["200g", 80]], 5, "fcb4885a-eaf3-4468-a09c-0ec75482693b"],
  ["Cookies", "Triple Choco Cookies", [["200g", 130]], 5, "p-36"],
  ["Cookies", "Chilli Cheese Toast", [["100g", 80]], 5, null],
  ["Cookies", "Coconut Macaroon", [["150g", 110]], 5, null],
  ["Cookies", "Cranberry Fingers", [["200g", 120]], 5, "6407444f-4ffc-4658-ad5d-bde0179f1b53"],
  ["Cookies", "Crunchy Peanut Butter Cookies", [["200g", 130]], 5, null],
  ["Cookies", "Desi Ghee Atta Kocookies", [["150g", 90]], 5, null],
  ["Cookies", "French Hearts", [["200g", 110]], 5, "c5827eaf-3cc9-4e6c-8414-9b762d7a7806"],
  ["Cookies", "Granola Cookies", [["200g", 130]], 5, "p-37"],
  ["Cookies", "Indian Spice", [["200g", 80]], 5, "1c8f9c35-523b-4d4a-af70-b2d5cb638e44"],
  ["Cookies", "Osmania Kookies", [["200g", 80]], 5, null],
  ["Cookies", "Peanut Butter Cookies", [["200g", 130]], 5, "p-35"],
  ["Cookies", "Ragi Cookies", [["200g", 100]], 5, null],
  ["Cookies", "Salted Ajwain Cookies", [["200g", 80]], 5, null],
  ["Cookies", "Salted Jeera Cookies", [["200g", 80]], 5, null],
  ["Cookies", "Shrewsbury Cookies", [["200g", 160]], 5, "e30d595b-24f0-432c-88e3-6bcc775c9c0c"],
  ["Cookies", "Walnut Brownie Cookies", [["200g", 130]], 5, "86b73e95-5812-43ba-94a1-f10a52d14495"],
  ["Jumbo Kookies", "Choco Chip", [["50g", 60]], 5, "449c10d9-ee78-42f3-a5a0-f03bd498fd49"],
  ["Jumbo Kookies", "Oats Almond", [["50g", 60]], 5, "c1bb28bb-6c5a-41fd-9f61-6f68f2794a07"],
  ["Jumbo Kookies", "Anzac Cookies", [["50g", 60]], 5, "e42f4d00-431e-4557-8d5d-1ac89d547f11"],
  ["Breads & Bun", "Burger", [["2 pcs", 45]], 0, "p-7"],
  ["Breads & Bun", "Classic Milk Bread", [["400g", 69]], 0, "p-5"],
  ["Breads & Bun", "Garlic Bread", [["200g", 60]], 0, "p-6"],
  ["Breads & Bun", "Multigrain Bread", [["400g", 75]], 0, "p-3"],
  ["Breads & Bun", "Olive Oil Bread", [["400g", 99]], 0, "p-2"],
  ["Breads & Bun", "Pizza", [["Pack", 70]], 0, "p-9"],
  ["Breads & Bun", "Wheat Olive Oil Bread", [["400g", 109]], 0, "805ee7d6-0d0f-47f4-95b7-d769f7f0cc7b"],
  ["Breads & Bun", "Wheat Pav Bun", [["6 pcs", 70]], 0, "p-8"],
  ["Breads & Bun", "Wheat Pizza", [["Pack", 70]], 0, "p-10"],
  ["Breads & Bun", "Whole Wheat Bread", [["500g", 79]], 0, "p-1"],
  ["Breads & Bun", "Sourdough Bread – Classic White (Tin)", [["", 130]], 0, null],
  ["Breads & Bun", "Sourdough Bread – Whole Meal Wheat (Tin)", [["", 140]], 0, null],
  ["Breads & Bun", "Sourdough Bread – Honey Oat Whole Meal Wheat (Tin)", [["", 150]], 0, null],
  ["Breads & Bun", "Sourdough Bread – Classic White (Whole Loaf)", [["", 160]], 0, null],
  ["Breads & Bun", "Sourdough Bread – Whole Meal Wheat (Whole Loaf)", [["", 170]], 0, null],
  ["Breads & Bun", "Sourdough Bread – Honey Oat Whole Meal Wheat (Whole Loaf)", [["", 180]], 0, null],
  ["Bun", "Korean Bun", [["1 pc", 90]], 5, null],
  ["Bun", "Bun Butter Jam", [["1 pc", 70]], 5, null],
  ["Bun", "Custard Bun", [["1 pc", 70]], 5, null],
  ["Bun", "Raisin Bun", [["Pack of 3", 79]], 5, null],
  ["Brownies", "Belgian Chocolate Big", [["70g", 90]], 5, "p-25"],
  ["Brownies", "Biscoff Brownie Small", [["50g", 80]], 5, "p-28"],
  ["Brownies", "Caramel Brownie Small", [["50g", 80]], 5, "p-26"],
  ["Brownies", "Nutella Brownie Small", [["50g", 80]], 5, "p-27"],
  ["Bruschetta", "Bruschetta Cheese", [["100g", 95]], 5, "p-33"],
  ["Bruschetta", "Bruschetta Indspice", [["100g", 95]], 5, "p-32"],
  ["Bruschetta", "Bruschetta Peri Peri", [["100g", 95]], 5, "p-31"],
  ["Cakes & Pastries", "Muffins", [["4 pcs", 70]], 5, "p-24"],
  ["Cakes & Pastries", "Plum Cake", [["400g", 380]], 5, null],
  ["Cakes & Pastries", "Walnut Cake", [["400g", 450]], 5, null],
  ["Cakes & Pastries", "Cashew Cake", [["400g", 450]], 5, null],
  ["Cakes & Pastries", "Mixed Fruit Cake", [["400g", 400]], 5, null],
  ["Cakes & Pastries", "Belgian Chocolate Butter Cake", [["400g", 450]], 5, null],
  ["Cakes & Pastries", "Lava Cake", [["30g", 25]], 5, null],
  ["Cakes & Pastries", "Cupcake", [["30g", 25]], 5, null],
  ["Cakes & Pastries", "Pastry – Black Forest", [["", 90]], 5, null],
  ["Cakes & Pastries", "Pastry – Chocolate Truffle", [["", 90]], 5, null],
  ["Cakes & Pastries", "Pastry – Caramel", [["", 90]], 5, null],
  ["Cakes & Pastries", "Pastry – Butterscotch", [["", 90]], 5, null],
  ["Cakes & Pastries", "Pastry – White Truffle", [["", 90]], 5, null],
  ["Cakes & Pastries", "Pastry – White Forest", [["", 90]], 5, null],
  ["Cakes & Pastries", "Cheesecake – Biscoff", [["", 110]], 5, null],
  ["Cakes & Pastries", "Cheesecake – Caramel", [["", 110]], 5, null],
  ["Cakes & Pastries", "Cheesecake – Nutella", [["", 110]], 5, null],
  ["Cakes & Pastries", "Bento Cake – Black Forest", [["4 inch", 120]], 5, null],
  ["Cakes & Pastries", "Bento Cake – Chocolate Truffle", [["4 inch", 120]], 5, null],
  ["Cakes & Pastries", "Bento Cake – Caramel", [["4 inch", 120]], 5, null],
  ["Cakes & Pastries", "Bento Cake – Butterscotch", [["4 inch", 120]], 5, null],
  ["Cakes & Pastries", "Bento Cake – White Truffle", [["4 inch", 120]], 5, null],
  ["Cakes & Pastries", "Bento Cake – White Forest", [["4 inch", 120]], 5, null],
  ["Custom Cakes", "Custom Cake – any flavour", [["½ kg", 350], ["1 kg", 650]], 5, null],
  ["Cake (Long Cake)", "Walnut", [["", 90]], 5, null],
  ["Cake (Long Cake)", "Butter Chocolate", [["", 90]], 5, null],
  ["Cake (Long Cake)", "Plum", [["", 90]], 5, null],
  ["Cake (Long Cake)", "Cashew Nut", [["", 90]], 5, null],
  ["Cake (Long Cake)", "Light Fruit", [["", 90]], 5, null],
  ["Tea Cakes", "Golden Krust Cake (Honey Bell Cake)", [["25g", 15]], 5, "p-14"],
  ["Tea Cakes", "Lemon Tea Cake", [["200g", 160]], 5, "p-15"],
  ["Tea Cakes", "Mix Berry Tea Cake", [["200g", 160]], 5, "p-17"],
  ["Tea Cakes", "Vanilla Tea Cake", [["200g", 160]], 5, "p-16"],
  ["Puff", "Veg Puff", [["", 30]], 5, null],
  ["Puff", "Paneer Puff", [["", 40]], 5, null],
  ["Puff", "Jain Puff", [["", 40]], 5, null],
  ["Puff", "Puff Boat – Chilli Paneer", [["", 45]], 5, null],
  ["Puff", "Puff Boat – Manchurian", [["", 45]], 5, null],
  ["Flatbread & Puff Pastry", "Mini Vol-au-Vents", [["Pack", 299]], 5, "p-13"],
  ["Flatbread & Puff Pastry", "Pita", [["100g", 99]], 0, "p-11"],
  ["Flatbread & Puff Pastry", "Vol-au-Vents", [["Pack", 230]], 5, "p-12"],
  ["Rusk", "Wheat Butter Rusk", [["200g", 60]], 5, "e3cf8a5e-fb84-4d2d-9ced-633ecd1a666f"],
  ["Rusk", "Amritsar Rusk", [["200g", 60]], 5, "fd846926-aa0a-4147-be44-40eac0ccce42"],
  ["Rusk", "Japanese Rusk", [["200g", 90]], 5, "7f19a843-900b-471a-85a7-ab6cf179d8b4"],
  ["Rolls", "Palm Sugar Cream Roll", [["", 25]], 5, "p-29"],
  ["Rolls", "Plain Cream Roll", [["", 20]], 5, "p-30"],
];

/** Categories renamed by the list (old name -> new name); they keep their id. */
const RENAMED: Record<string, string> = { "Jumbo Cookies": "Jumbo Kookies", "Buns": "Bun" };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The catalogue as the list says it should be. Safe to run more than once: the result is the same. */
export function applyCatalogUpdate(config: Pick<PublicConfig, "products" | "categories" | "settings">): { products: Product[]; categories: StoreCategory[]; summary: string } {
  const order = [...new Set(ROWS.map((r) => r[0]))];
  const renameCategory = (name: string) => RENAMED[name] ?? name;
  const gstRates = config.settings.gstRates;
  const gst = (rate: number) => (gstRates.includes(rate) ? rate : rate > 0 && gstRates.includes(5) ? 5 : gstRates[0] ?? 0);

  // Categories: the list's order first (existing ones keep their id), then any others, hidden.
  const existingCats = config.categories.map((c) => ({ ...c, name: renameCategory(c.name) }));
  const categories: StoreCategory[] = order.map((name) => {
    const found = existingCats.find((c) => c.name === name);
    return found ? { ...found, active: true } : { id: slug(name), name, active: true };
  });
  for (const c of existingCats) if (!categories.some((x) => x.name === c.name)) categories.push({ ...c, active: false });

  const byId = new Map(config.products.map((p) => [p.id, p]));
  const used = new Set<string>();
  let updated = 0, added = 0;
  const listed: Product[] = ROWS.map(([category, name, sizes, rate, liveId]) => {
    const existing = liveId ? byId.get(liveId) : undefined;
    const id = existing?.id ?? `p-${slug(name)}`;
    used.add(id);
    const variants = sizes.map(([size, price], i) => ({ id: existing?.variants[i]?.id ?? `${id}-v${i + 1}`, name: size, price }));
    if (existing) {
      updated++;
      return { ...existing, name, category, variants, gstRate: gst(rate), eggless: true, active: true };
    }
    added++;
    return { id, name, description: "Freshly baked at our Guindy bakehouse.", category, eggless: true, hsn: "1905", gstRate: gst(rate), accent: "#f6c9c9", crop: "50% 50%", active: true, featured: false, variants };
  });
  // Anything not in the list stays in the catalogue, hidden (renamed categories followed).
  const others = config.products.filter((p) => !used.has(p.id)).map((p) => ({ ...p, category: renameCategory(p.category), eggless: true, active: false }));
  return { products: [...listed, ...others], categories, summary: `${updated} updated · ${added} added · ${others.length} hidden (not in the list)` };
}
