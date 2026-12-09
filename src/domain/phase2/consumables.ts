import type { AllocationPost } from "./month-allocation";

export const consumableGroups = {
  makeup: "Maquillage et soins",
  grooming: "Cheveux et barbe",
  hygiene: "Hygiène",
  kitchen: "Cuisine et vaisselle",
  home: "Linge et entretien",
  pantry: "Fond de placard",
  mobility: "Voiture",
  routines: "Tabac, vape et café",
  occasions: "Soirées et pêche",
  custom: "Mes ajouts",
} as const;
export type ConsumableGroup = keyof typeof consumableGroups;
type Person = "Manon" | "Adrien";
export type Consumable = {
  label: string;
  group: ConsumableGroup;
  art: string;
  post: AllocationPost;
  person?: Person;
  declared?: boolean;
};
export type ConsumableReference = { names: string[]; date?: string; price?: number; uncertain?: boolean };

const clay = "/planned-visuals/builder/clay/";
const presets = "/planned-visuals/composer/presets/";
const commerce = "/planned-visuals/commerce/categories/";
function item(label: string, group: ConsumableGroup, art: string, options: Partial<Pick<Consumable, "post" | "person" | "declared">> = {}): Consumable {
  const post = group === "makeup" || group === "grooming" ? "other-leisure" : group === "mobility" ? "vehicle"
    : group === "occasions" ? "activities" : "groceries";
  return { label, group, art: (art.startsWith("/") ? art : clay + art + ".webp"), post, ...options };
}
const manon = { person: "Manon" } as const;
const adrien = { person: "Adrien" } as const;
const household = { declared: true } as const;
const tobacco = { post: "tobacco-vape" } as const;

export const productRows = {
  mascara: item("Mascara", "makeup", "beauty/mascara", manon),
  brows: item("Crayon à sourcils", "makeup", "beauty/eyebrow-pencil", manon),
  setting: item("Spray fixateur", "makeup", "beauty/setting-spray", manon),
  vitaminC: item("Sérum vitamine C", "makeup", presets + "face-serum.webp", manon),
  snail: item("Soin à la mucine d’escargot", "makeup", presets + "care-lotion.webp", manon),
  faceCream: item("Crème hydratante visage", "makeup", "beauty/face-cream", manon),
  faceWash: item("Nettoyant visage", "makeup", "beauty/face-cleanser", manon),
  collagen: item("Crème au collagène", "makeup", presets + "face-moisturizer.webp", manon),
  masks: item("Masques tissu visage", "makeup", "beauty/face-mask", manon),
  depilatoryWax: item("Cire d’épilation", "makeup", "beauty/hair-wax", manon),
  talc: item("Talc d’épilation", "makeup", "beauty/body-cream", manon),
  polishRemover: item("Dissolvant", "makeup", "beauty/makeup-remover", manon),
  topCoat: item("Base et top coat", "makeup", "beauty/nail-polish", manon),
  nailStickers: item("Stickers pour ongles", "makeup", "beauty/nail-polish", manon),
  eyeliner: item("Eyeliner", "makeup", "beauty/eyeliner", manon),
  makeupRemover: item("Démaquillant", "makeup", "beauty/makeup-remover", manon),
  toner: item("Lotion ou tonique visage", "makeup", presets + "facial-toner.webp", manon),
  bodyCream: item("Crème pour le corps", "makeup", "beauty/body-cream", manon),
  wax: item("Cire coiffante", "grooming", "beauty/hair-wax", { ...adrien, declared: true }),
  beardBalm: item("Baume à barbe", "grooming", "beauty/face-cream", adrien),
  beardPencil: item("Crayon à barbe", "grooming", "beauty/eyebrow-pencil", adrien),
  beardDye: item("Coloration pour barbe", "grooming", "beauty/setting-spray", adrien),
  castor: item("Huile de ricin", "grooming", presets + "care-lotion.webp", manon),
  fiber: item("Soin fortifiant cheveux", "grooming", "beauty/conditioner", manon),
  toothpaste: item("Dentifrice", "hygiene", "beauty/toothpaste"),
  toothbrush: item("Brosses à dents ou têtes de rechange", "hygiene", "beauty/toothpaste"),
  handSoap: item("Savon pour les mains", "hygiene", "beauty/shower-gel"),
  showerGel: item("Gel douche", "hygiene", "beauty/shower-gel"),
  shampoo: item("Shampoing", "hygiene", "beauty/shampoo"),
  conditioner: item("Après-shampoing", "hygiene", "beauty/conditioner"),
  deodorant: item("Déodorants", "hygiene", "beauty/deodorant"),
  razors: item("Rasoirs et lames", "hygiene", "beauty/razor-blades"),
  shaveGel: item("Mousse ou gel de rasage", "hygiene", "beauty/shower-gel"),
  cotton: item("Cotons", "hygiene", "beauty/face-mask"),
  cottonSwabs: item("Coton-tiges", "hygiene", "beauty/cotton-swabs"),
  menstrual: item("Protections périodiques", "hygiene", "household/toilet-paper"),
  tablets: item("Pastilles lave-vaisselle", "kitchen", "household/dishwasher", household),
  dishSoap: item("Liquide vaisselle", "kitchen", "household/dish-soap"),
  sponges: item("Éponges", "kitchen", "household/sponge"),
  dishwasherSalt: item("Sel régénérant", "kitchen", "household/dishwasher"),
  rinseAid: item("Liquide de rinçage", "kitchen", "household/dish-soap"),
  paperTowels: item("Essuie-tout", "kitchen", "household/paper-towels"),
  bakingPaper: item("Papier cuisson", "kitchen", "household/paper-towels"),
  foil: item("Papier aluminium", "kitchen", "home/kitchen"),
  wrap: item("Film alimentaire", "kitchen", "home/kitchen"),
  freezerBags: item("Sacs congélation", "kitchen", "home/storage"),
  detergent: item("Lessive", "home", "household/laundry", household),
  stainRemover: item("Détachant pour le linge", "home", "household/laundry"),
  laundryNets: item("Filets de lavage", "home", "household/laundry"),
  colourCatchers: item("Lingettes anti-décoloration", "home", "household/paper-towels"),
  softener: item("Adoucissant", "home", "household/laundry"),
  binBags: item("Sacs-poubelle", "home", "household/trash-bags"),
  toiletPaper: item("Papier toilette", "home", "household/toilet-paper"),
  floorCleaner: item("Nettoyant sols", "home", "household/floor"),
  generalCleaner: item("Spray multi-usages", "home", "household/windows"),
  toiletCleaner: item("Produit WC", "home", "household/toilet"),
  glassCleaner: item("Produit vitres", "home", "household/windows"),
  limescale: item("Anticalcaire", "home", "household/toilet"),
  airFreshener: item("Désodorisant d’intérieur", "home", "household/air-freshener"),
  oil: item("Huile alimentaire", "pantry", "food/pantry"),
  vinegar: item("Vinaigre", "pantry", "food/pantry"),
  salt: item("Sel", "pantry", "food/pantry"),
  pepper: item("Poivre", "pantry", "food/pantry"),
  spices: item("Épices", "pantry", "food/pantry"),
  flour: item("Farine", "pantry", "food/pantry"),
  sugar: item("Sucre", "pantry", "food/pantry"),
  pasta: item("Pâtes", "pantry", "food/pantry"),
  rice: item("Riz", "pantry", "food/pantry"),
  canned: item("Conserves", "pantry", "food/pantry"),
  sauces: item("Sauces", "pantry", "food/pantry"),
  coffee: item("Café à la maison", "pantry", "drinks/coffee"),
  tea: item("Thé à la maison", "pantry", "drinks/coffee"),
  fuel: item("Carburant", "mobility", "transport/fuel", household),
  washerFluid: item("Liquide lave-glace", "mobility", "automotive/washer-fluid"),
  cigarettes: item("Tabac et cigarettes", "routines", commerce + "tobacco.webp", { ...tobacco, declared: true }),
  pods: item("Cartouches de vape", "routines", commerce + "vape.webp", { ...tobacco, ...manon }),
  coils: item("Résistances de vape", "routines", commerce + "vape.webp", { ...tobacco, ...manon }),
  liquids: item("Liquide de recharge pour vape", "routines", commerce + "vape.webp", { ...tobacco, ...manon }),
  workCoffee: item("Cafés au travail", "routines", "drinks/coffee", { ...adrien, declared: true, post: "work-adrien" }),
  spirit: item("Bouteille pour les soirées", "occasions", "drinks/shared-bottle-closed", household),
  mixers: item("Diluants pour les soirées", "occasions", "drinks/soft", household),
  cocktails: item("Ingrédients à cocktails", "occasions", "drinks/cocktail-closed", household),
  nachos: item("Nachos", "occasions", "food/chips", household),
  pistachio: item("Biscuits à la pistache", "occasions", "food/dessert", household),
  bait: item("Appâts de pêche", "occasions", "activities/fishing"),
  fishingRig: item("Petits montages de pêche", "occasions", "activities/fishing"),
} satisfies Record<string, Consumable>;

export const customConsumableArt = clay + "intent/purchase.webp";
