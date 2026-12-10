import { productRows, type ConsumableGroup, type ConsumableReference } from "./consumables";
import type { ProductKey } from "./month-activity-plan";

export const shoppingCategories = {
  food: "Alimentation",
  home: "Maison",
  hygiene: "Hygiène",
  beauty: "Beauté et soins",
  mobility: "Voiture",
  routines: "Tabac, vape et café",
  outings: "Soirées et pêche",
} as const;
export type ShoppingCategory = keyof typeof shoppingCategories;
export const shoppingCategoryKeys = Object.keys(shoppingCategories) as ShoppingCategory[];

const categoriesByFamily: Record<Exclude<ConsumableGroup, "custom">, ShoppingCategory> = {
  pantry: "food", kitchen: "home", home: "home", hygiene: "hygiene",
  makeup: "beauty", grooming: "beauty", mobility: "mobility", routines: "routines", occasions: "outings",
};

// First-use order for new catalogues. Each category keeps the same relative order.
const habitualOrder = [
  "toiletPaper", "handSoap", "toothpaste", "coffee", "showerGel", "workCoffee", "deodorant",
  "cigarettes", "tablets", "dishSoap", "oil", "salt", "pepper", "faceWash", "faceCream",
  "binBags", "detergent", "shampoo", "fuel", "pasta", "rice", "sponges", "spices",
  "paperTowels", "sauces", "mascara", "brows", "makeupRemover", "wax", "conditioner",
  "razors", "cotton", "beardBalm", "liquids", "pods", "tea", "generalCleaner",
  "menstrual", "cottonSwabs", "vitaminC", "snail", "bodyCream", "shaveGel", "toiletCleaner",
  "floorCleaner", "softener", "canned", "vinegar", "sugar", "bakingPaper", "foil", "wrap",
  "airFreshener", "colourCatchers", "stainRemover", "eyeliner", "setting", "beardPencil",
  "flour", "freezerBags", "toner", "collagen", "castor", "fiber", "washerFluid", "toothbrush",
  "limescale", "glassCleaner", "dishwasherSalt", "rinseAid", "coils", "depilatoryWax", "talc",
  "polishRemover", "topCoat", "nailStickers", "masks", "beardDye", "laundryNets",
  "spirit", "mixers", "nachos", "cocktails", "bait", "fishingRig", "pistachio",
] as const satisfies readonly ProductKey[];

const rank = new Map<ProductKey, number>(habitualOrder.map((key, index) => [key, index]));
export const shoppingProducts = (Object.keys(productRows) as ProductKey[]).sort((a, b) =>
  (rank.get(a) ?? habitualOrder.length) - (rank.get(b) ?? habitualOrder.length)
  || productRows[a].label.localeCompare(productRows[b].label, "fr"));

export function shoppingCategory(product: ProductKey): ShoppingCategory {
  const { group } = productRows[product];
  return group === "custom" ? "home" : categoriesByFamily[group];
}

const suggestedPlaces: Partial<Record<ProductKey, string>> = {
  cigarettes: "Bureau de tabac",
  liquids: "Boutique vape ou en ligne",
  pods: "Boutique vape ou en ligne",
  coils: "Boutique vape ou en ligne",
  fuel: "Station-service",
  washerFluid: "Supermarché ou centre auto",
  workCoffee: "Au travail",
  bait: "Magasin de pêche ou en ligne",
  fishingRig: "Magasin de pêche ou en ligne",
  laundryNets: "Supermarché ou en ligne",
};

export type ShoppingPlace = { label: string; observed: boolean };
export type ShoppingPlaces = Partial<Record<ProductKey, ShoppingPlace>>;

export function shoppingPlace(product: ProductKey, reference?: ConsumableReference): ShoppingPlace {
  if (reference?.merchant && !reference.uncertain) {
    const location = reference.pointOfSale;
    const detail = location ?? (/^amazon\b/iu.test(reference.merchant) ? "En ligne" : undefined);
    return { label: detail ? reference.merchant + " · " + detail : reference.merchant, observed: true };
  }
  const category = shoppingCategory(product);
  const label = suggestedPlaces[product] ?? (category === "beauty" ? "Magasin à préciser" : "Supermarché");
  return { label, observed: false };
}
