"use client";

import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { CalendarDays, CarFront, Check, ChevronDown, Coffee, Droplets, House, LayoutGrid, MapPin, Search, ShoppingBasket, Sparkles } from "lucide-react";
import { consumableArtFraming } from "@/app/objectifs/consumable-art-framing";
import { productRows } from "@/domain/phase2/consumables";
import { shoppingCategories, shoppingCategory, shoppingCategoryKeys, shoppingPlace, shoppingProducts,
  type ShoppingCategory, type ShoppingPlaces,
} from "@/domain/phase2/consumables-shopping";
import type { ProductKey } from "@/domain/phase2/month-activity-plan";
import styles from "./stock-setup.module.css";

const categoryIcons = {
  all: LayoutGrid, food: ShoppingBasket, home: House, hygiene: Droplets, beauty: Sparkles,
  mobility: CarFront, routines: Coffee, outings: CalendarDays,
} as const;
const choices = ["all", ...shoppingCategoryKeys] as const;
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

export function ProductArt({ product, size }: { product: ProductKey; size: number }) {
  const { art } = productRows[product];
  return <span className={styles.art} style={{ "--art-size": `${size}px` } as CSSProperties}>
    <Image src={art} alt="" width={size} height={size} style={{ transform: consumableArtFraming[art] }}
      loading={size < 72 ? "lazy" : undefined} unoptimized draggable={false} />
  </span>;
}

export function ProductCatalogue({ places, selected, onSelect, focusOnMount = false }: {
  places: ShoppingPlaces; selected?: ProductKey; onSelect?: (product: ProductKey) => void; focusOnMount?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ShoppingCategory | "all">("all");
  const [choosing, setChoosing] = useState(false);
  const chooser = useRef<HTMLButtonElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const categoriesId = useId();
  const Icon = categoryIcons[category];
  const terms = normalize(query).split(/\s+/u).filter(Boolean);
  const visible = shoppingProducts.flatMap(product => {
    if (category !== "all" && shoppingCategory(product) !== category) return [];
    const place = places[product] ?? shoppingPlace(product);
    const label = productRows[product].label;
    const searchable = normalize(label + " " + place.label);
    return terms.every(term => searchable.includes(term)) ? [{ product, place, label }] : [];
  });

  useEffect(() => {
    if (focusOnMount) chooser.current?.focus();
  }, [focusOnMount]);

  function choose(value: ShoppingCategory | "all") {
    setCategory(value);
    setChoosing(false);
    results.current?.scrollTo(0, 0);
    chooser.current?.focus();
  }

  return <>
    <div className={styles.catalogControls} onKeyDown={event => {
      if (event.key === "Escape" && choosing) {
        event.preventDefault();
        event.stopPropagation();
        setChoosing(false);
        chooser.current?.focus();
      }
    }}>
      <button ref={chooser} className={styles.categoryButton} type="button" aria-controls={categoriesId}
        aria-expanded={choosing} onClick={() => setChoosing(open => !open)}>
        <Icon size={20} aria-hidden />
        <span><small>Catégorie</small><strong>{category === "all" ? "Tous les produits" : shoppingCategories[category]}</strong></span>
        <ChevronDown size={18} aria-hidden />
      </button>
      <div id={categoriesId} hidden={!choosing} className={styles.categoryGrid} role="group" aria-label="Catégories">
        {choices.map(key => {
          const ChoiceIcon = categoryIcons[key];
          return <button key={key} type="button" aria-pressed={key === category} onClick={() => choose(key)}>
            <ChoiceIcon size={19} aria-hidden />
            <span>{key === "all" ? "Tout" : shoppingCategories[key]}</span>
            {key === category && <Check size={15} aria-hidden />}
          </button>;
        })}
      </div>
      <label className={styles.search}>
        <Search size={18} aria-hidden />
        <input type="search" aria-label="Rechercher un produit ou un magasin" placeholder="Produit ou magasin"
          value={query} onChange={event => { setQuery(event.currentTarget.value); results.current?.scrollTo(0, 0); }} />
      </label>
    </div>
    <div ref={results} className={styles.catalogScroll}>
      {visible.length ? <ul className={styles.catalog}>{visible.map(({ product, place, label }) => {
        const content = <>
          <ProductArt product={product} size={66} />
          <span className={styles.catalogName}>{label}</span>
          <small className={styles.catalogPlace} data-observed={place.observed || undefined}>
            {place.observed && <MapPin size={11} aria-hidden />}
            <span><span className="sr-only">{place.observed ? "Achat identifié chez " : "Lieu proposé "}</span>{place.label}</span>
          </small>
        </>;
        return <li key={product}>{onSelect
          ? <button className={styles.catalogItem} type="button" aria-pressed={selected === product} onClick={() => onSelect(product)}>{content}</button>
          : <div className={styles.catalogItem}>{content}</div>}</li>;
      })}</ul> : <p role="status">Aucun produit trouvé.</p>}
    </div>
  </>;
}
