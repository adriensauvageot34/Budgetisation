import type { AllocationPost } from "./month-allocation";
import type { ConsumableObservation } from "./consumable-tracking";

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
export type ConsumableReference = { names: string[]; date?: string; price?: number; uncertain?: boolean;
  merchant?: string; pointOfSale?: string; history?: ConsumableObservation[] };

const clay = "/planned-visuals/builder/clay/";
const cutouts = "/planned-visuals/consumables/";
const presets = "/planned-visuals/composer/presets/";
const commerce = "/planned-visuals/commerce/categories/";
function item(label: string, group: ConsumableGroup, art: string, options: Partial<Pick<Consumable, "post" | "person" | "declared">> = {}): Consumable {
  const post = group === "makeup" || group === "grooming" ? "other-leisure" : group === "mobility" ? "vehicle"
    : group === "occasions" ? "activities" : "groceries";
  return { label, group, art: (art.startsWith("/") ? art : cutouts + art + ".webp"), post, ...options };
}
const manon = { person: "Manon" } as const;
const adrien = { person: "Adrien" } as const;
const household = { declared: true } as const;
const tobacco = { post: "tobacco-vape" } as const;

export const productRows = {
  // Separate keys keep earlier generic observations and purchases intact.
  perfume: item("Parfums", "makeup", "setting"),
  hairAccessories: item("Accessoires pour cheveux", "grooming", presets + "hair-wax.webp"),
  vacuumBags: item("Sacs aspirateur", "home", presets + "trash-bags.webp"),
  largeBinBags: item("Grands sacs-poubelle", "home", presets + "trash-bags.webp"),
  smallBinBags: item("Petits sacs-poubelle", "home", presets + "trash-bags.webp"),
  pads: item("Serviettes hygiéniques", "hygiene", "menstrual"),
  liners: item("Protège-slips", "hygiene", "menstrual"),
  tampons: item("Tampons", "hygiene", "menstrual"),
  mascara: item("Mascara", "makeup", presets + "mascara.webp", manon),
  brows: item("Crayon à sourcils", "makeup", presets + "eyebrow-pencil.webp", manon),
  setting: item("Spray fixateur", "makeup", "setting", manon),
  vitaminC: item("Sérum vitamine C", "makeup", presets + "face-serum.webp", manon),
  snail: item("Soin à la mucine d’escargot", "makeup", presets + "care-lotion.webp", manon),
  faceCream: item("Crème hydratante visage", "makeup", presets + "face-moisturizer.webp", manon),
  faceWash: item("Nettoyant visage", "makeup", presets + "face-cleanser.webp", manon),
  collagen: item("Crème au collagène", "makeup", presets + "face-moisturizer.webp", manon),
  masks: item("Masques tissu visage", "makeup", "masks", manon),
  depilatoryWax: item("Cire d’épilation", "makeup", presets + "hair-wax.webp", manon),
  talc: item("Talc d’épilation", "makeup", "body-cream", manon),
  polishRemover: item("Dissolvant", "makeup", presets + "makeup-remover.webp", manon),
  topCoat: item("Base et top coat", "makeup", "top-coat", manon),
  nailStickers: item("Stickers pour ongles", "makeup", "top-coat", manon),
  eyeliner: item("Eyeliner", "makeup", presets + "eyeliner.webp", manon),
  makeupRemover: item("Démaquillant", "makeup", presets + "makeup-remover.webp", manon),
  toner: item("Lotion ou tonique visage", "makeup", presets + "facial-toner.webp", manon),
  bodyCream: item("Crème pour le corps", "makeup", "body-cream", manon),
  wax: item("Cire coiffante", "grooming", presets + "hair-wax.webp", { ...adrien, declared: true }),
  beardBalm: item("Baume à barbe", "grooming", presets + "face-moisturizer.webp", adrien),
  beardPencil: item("Crayon à barbe", "grooming", presets + "eyebrow-pencil.webp", adrien),
  beardDye: item("Coloration pour barbe", "grooming", "setting", adrien),
  castor: item("Huile de ricin", "grooming", presets + "care-lotion.webp", manon),
  fiber: item("Soin fortifiant cheveux", "grooming", "conditioner", manon),
  toothpaste: item("Dentifrice", "hygiene", "toothpaste"),
  toothbrush: item("Brosses à dents ou têtes de rechange", "hygiene", "toothbrush"),
  handSoap: item("Savon pour les mains", "hygiene", "hand-soap"),
  showerGel: item("Gel douche", "hygiene", "shower-gel"),
  shampoo: item("Shampoing", "hygiene", "shampoo"),
  conditioner: item("Après-shampoing", "hygiene", "conditioner"),
  deodorant: item("Déodorants", "hygiene", "deodorant"),
  razors: item("Rasoirs et lames", "hygiene", "razors"),
  shaveGel: item("Mousse ou gel de rasage", "hygiene", "shave-gel"),
  cotton: item("Cotons", "hygiene", "cotton"),
  cottonSwabs: item("Coton-tiges", "hygiene", "cotton-swabs"),
  menstrual: item("Protections périodiques", "hygiene", "menstrual"),
  tablets: item("Pastilles lave-vaisselle", "kitchen", presets + "dishwasher-tablets.webp", household),
  dishSoap: item("Liquide vaisselle", "kitchen", presets + "dishwashing-liquid.webp"),
  sponges: item("Éponges", "kitchen", presets + "sponges.webp"),
  dishwasherSalt: item("Sel régénérant", "kitchen", "dishwasher-salt"),
  rinseAid: item("Liquide de rinçage", "kitchen", "rinse-aid"),
  paperTowels: item("Essuie-tout", "kitchen", presets + "paper-towels.webp"),
  bakingPaper: item("Papier cuisson", "kitchen", "baking-paper"),
  foil: item("Papier aluminium", "kitchen", "foil"),
  wrap: item("Film alimentaire", "kitchen", "wrap"),
  freezerBags: item("Sacs congélation", "kitchen", "freezer-bags"),
  detergent: item("Lessive", "home", presets + "laundry-detergent.webp", household),
  stainRemover: item("Détachant pour le linge", "home", "stain-remover"),
  laundryNets: item("Filets de lavage", "home", "laundry-nets"),
  colourCatchers: item("Lingettes anti-décoloration", "home", "colour-catchers"),
  softener: item("Adoucissant", "home", "softener"),
  binBags: item("Sacs-poubelle", "home", presets + "trash-bags.webp"),
  toiletPaper: item("Papier toilette", "home", presets + "toilet-paper.webp"),
  floorCleaner: item("Nettoyant sols", "home", presets + "floor-cleaner.webp"),
  generalCleaner: item("Spray multi-usages", "home", "general-cleaner"),
  toiletCleaner: item("Produit WC", "home", "toilet-cleaner"),
  glassCleaner: item("Produit vitres", "home", "glass-cleaner"),
  limescale: item("Anticalcaire", "home", "general-cleaner"),
  airFreshener: item("Désodorisant d’intérieur", "home", "air-freshener"),
  oil: item("Huile alimentaire", "pantry", "oil"),
  vinegar: item("Vinaigre", "pantry", "vinegar"),
  salt: item("Sel", "pantry", "salt"),
  pepper: item("Poivre", "pantry", "pepper"),
  spices: item("Épices", "pantry", "spices"),
  flour: item("Farine", "pantry", "flour"),
  sugar: item("Sucre", "pantry", "sugar"),
  pasta: item("Pâtes", "pantry", "pasta"),
  rice: item("Riz", "pantry", "rice"),
  canned: item("Conserves", "pantry", "canned"),
  sauces: item("Sauces", "pantry", "sauces"),
  coffee: item("Café à la maison", "pantry", "coffee"),
  tea: item("Thé à la maison", "pantry", "tea"),
  fuel: item("Carburant", "mobility", "fuel", household),
  washerFluid: item("Liquide lave-glace", "mobility", "washer-fluid"),
  cigarettes: item("Tabac et cigarettes", "routines", commerce + "tobacco.webp", { ...tobacco, declared: true }),
  pods: item("Cartouches de vape", "routines", commerce + "vape.webp", { ...tobacco, ...manon }),
  coils: item("Résistances de vape", "routines", commerce + "vape.webp", { ...tobacco, ...manon }),
  liquids: item("Liquide de recharge pour vape", "routines", commerce + "vape.webp", { ...tobacco, ...manon }),
  workCoffee: item("Cafés au travail", "routines", "coffee", { ...adrien, declared: true, post: "work-adrien" }),
  spirit: item("Bouteille pour les soirées", "occasions", clay + "drinks/shared-bottle-closed.webp", household),
  mixers: item("Diluants pour les soirées", "occasions", "mixers", household),
  cocktails: item("Ingrédients à cocktails", "occasions", clay + "drinks/cocktail-closed.webp", household),
  nachos: item("Nachos", "occasions", "nachos", household),
  pistachio: item("Biscuits à la pistache", "occasions", "pistachio", household),
  bait: item("Appâts de pêche", "occasions", presets + "fishing-day.webp"),
  fishingRig: item("Petits montages de pêche", "occasions", presets + "fishing-day.webp"),
} satisfies Record<string, Consumable>;

export const customConsumableArt = clay + "v22/compact/v22-art-extra-purchase-intent.webp";
