"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, CalendarDays, CarFront, ChevronLeft, ChevronRight, MapPin, Route } from "lucide-react";
import { ClayIcon, type ClayIconName } from "@/components/layout/clay-icon";
import type { RealizedCommute, RealizedPostDetail, RealizedPostOperation } from "@/domain/phase2/realized-budget-posts";
import type { MomentLifeMoneySummary } from "@/query-api";
import { HistorySemanticIcon } from "./semantic-icon";
import { formatFrenchDate } from "./presentation";
import { formatMoney } from "./renderers";
import styles from "./realized-post-cards.module.css";

function OutingParticipants({ outing, showNames = false }: {
  readonly outing: NonNullable<RealizedPostOperation["outing"]>; readonly showNames?: boolean;
}) {
  if (!outing.participants?.length) return null;
  return <ul className={styles.participants} aria-label="Participants">
    {outing.participants.map(name => <li key={name} title={name}>
      <span className={styles.participantPortrait} aria-hidden="true">
        <span>{name.slice(0, 1)}</span>
        {outing.portraits?.[name] && <img src={outing.portraits[name]} alt="" loading="lazy"
          onError={event => { event.currentTarget.hidden = true; }} />}
      </span>
      <span className={showNames ? undefined : "sr-only"}>{name}</span>
    </li>)}
  </ul>;
}

function PostOperationCard({ operation, icon, onOpen }: {
  readonly operation: RealizedPostOperation; readonly icon: ClayIconName; readonly onOpen?: () => void;
}) {
  const { outing, date, label, amount, image, illustration, subtitle, paymentCount, deduction } = operation;
  const title = outing?.title ?? label;
  const shownDate = outing?.date ?? date;
  const [failed, setFailed] = useState<string>();
  const brand = outing && (paymentCount ?? 0) > 1 ? undefined : image;
  const art = illustration === "coffee" ? "/planned-visuals/builder/clay/drinks/coffee.webp" : brand;
  const artwork = art === failed ? undefined : art;
  return <article className={styles.card} data-card-kind={outing ? "outing" : illustration}
    data-merchant-art={!!brand && artwork === brand || undefined}>
    <span className={styles.art}>
      {artwork ? <Image src={artwork} width={72} height={72} alt="" draggable={false} unoptimized
        onError={() => setFailed(artwork)} />
        : <ClayIcon name={illustration === "night" || illustration === "bar" ? illustration : icon} size={36} />}
    </span>
    <div className={styles.cardBody}>
      <header><h4 title={title}>{title}</h4><strong className={styles.amount}>{formatMoney(amount)}</strong></header>
      {outing ? <div className={styles.context}>
        {(shownDate || outing.place) && <p><MapPin size={12} aria-hidden />
          <span>{[shownDate && formatFrenchDate(shownDate, false), outing.place].filter(Boolean).join(" · ")}</span></p>}
        <OutingParticipants outing={outing} />
        {outing.travel && <p><Route size={12} aria-hidden /><span>{outing.travel}</span></p>}
      </div> : <div className={styles.context}>
        {subtitle && subtitle !== title && <p className={styles.subtitle} title={subtitle}>{subtitle}</p>}
        {shownDate && <p><CalendarDays size={12} aria-hidden />{formatFrenchDate(shownDate, false)}</p>}
      </div>}
      {paymentCount !== undefined && (paymentCount > 1 || illustration === "coffee") && <small>{paymentCount} paiement{paymentCount > 1 ? "s" : ""}</small>}
      {deduction && <small className={styles.deduction} title={deduction} aria-label={deduction}>Déduit</small>}
    </div>
    {onOpen && <button type="button" className={styles.openCard} data-open-outing={operation.id} aria-label={`Voir les paiements · ${title}`}
      aria-expanded={false} onClick={onOpen}><ChevronRight size={14} aria-hidden /></button>}
  </article>;
}

function CommuteCard({ commute }: { readonly commute: RealizedCommute }) {
  return <article className={styles.card} data-card-kind="commute" data-merchant-art>
    <span className={styles.art}><Image src="/brands/promotrans.svg" width={72} height={72} alt="" unoptimized /></span>
    <div className={styles.cardBody}>
      <header><h4>Carburant estimé</h4><strong className={styles.amount}>{formatMoney(commute.amount)}</strong></header>
      <div className={styles.context}>
        <p><CarFront size={13} aria-hidden /><span>Domicile ↔ travail · Manon</span></p>
        <p>{commute.basis === "certified-trips" ? `${commute.days} j. de trajets documentés`
          : `Repère historique · ${commute.days} j. ouvrés théoriques`}</p>
      </div>
      <small>Repère d’usage · hors total des dépenses.</small>
    </div>
  </article>;
}

function RelatedMomentCard({ moment }: { readonly moment: MomentLifeMoneySummary }) {
  return <article className={styles.card} data-card-kind="outing">
    <span className={styles.art}><HistorySemanticIcon iconKey={moment.fallbackIconKey} size={34} /></span>
    <div className={styles.cardBody}>
      <h4 title={moment.title}>{moment.title}</h4>
      <div className={styles.context}><p><CalendarDays size={12} aria-hidden />{formatFrenchDate(moment.startDate, false)}</p></div>
      <small>Moment du mois</small>
    </div>
  </article>;
}

export function RealizedPostCards({ label, icon, detail, contributors, moments, onLayout }: {
  readonly label: string;
  readonly icon: ClayIconName;
  readonly detail?: RealizedPostDetail;
  readonly contributors?: readonly RealizedPostOperation[];
  readonly moments?: readonly MomentLifeMoneySummary[];
  readonly onLayout?: (update: () => void) => void;
}) {
  const viewport = useRef<HTMLUListElement>(null);
  const [{ previous, next }, setEdges] = useState({ previous: false, next: false });
  const [selected, setSelected] = useState<string>();
  const back = useRef<HTMLButtonElement>(null);
  const opener = useRef<string>(null);
  const operations = detail?.operations.length ? detail.operations : contributors ?? [];
  const open = operations.find(operation => operation.id === selected);
  const outing = open?.outing;
  const payments = outing?.payments;
  const count = payments?.length ?? (operations.length + (detail?.commute ? 1 : 0) + (moments?.length ?? 0));

  function show(id?: string) {
    if (id) opener.current = id;
    const update = () => setSelected(id);
    if (onLayout) onLayout(update);
    else update();
  }

  useLayoutEffect(() => {
    if (selected) back.current?.focus({ preventScroll: true });
    else if (opener.current) {
      Array.from(viewport.current?.querySelectorAll<HTMLButtonElement>("[data-open-outing]") ?? [])
        .find(button => button.dataset.openOuting === opener.current)?.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [selected]);

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const update = () => {
      const previous = node.scrollLeft > 2;
      const next = node.scrollLeft + node.clientWidth < node.scrollWidth - 2;
      setEdges(edges => edges.previous === previous && edges.next === next ? edges : { previous, next });
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    node.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, [count, selected]);

  function move(direction: -1 | 1) {
    const node = viewport.current;
    if (!node) return;
    const item = node.firstElementChild?.getBoundingClientRect().width ?? 0;
    node.scrollBy({ left: Math.max(item, node.clientWidth * .72) * direction,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  const grocery = icon === "groceries" && !!detail?.largest;
  return <div className={styles.rail} data-expanded-outing={outing ? "" : undefined}>
    {open && outing && <div className={styles.outingHead}>
      <button ref={back} type="button" className={styles.back} onClick={() => show()} aria-label={`Revenir aux cartes · ${label}`}><ArrowLeft size={15} /></button>
      <h4>{outing.title}</h4>
      <span className={styles.monthAmount}>{formatMoney(open.amount)} <small>dans ce poste du mois</small></span>
      <OutingParticipants outing={outing} showNames />
    </div>}
    {(outing || grocery || detail?.mealBenefits || previous || next) && <div className={styles.top}>
      <p>
        {outing ? <>{count} paiement{count > 1 ? "s" : ""} rattaché{count > 1 ? "s" : ""}</> : <>
          {grocery && <>{detail!.operations.length} paiements · Plus gros {formatMoney(detail!.largest!.amount)}</>}
          {detail?.mealBenefits && <>{grocery && " · "}{formatMoney(detail.mealBenefits)} relevés sur les titres-restaurant</>}
        </>}
      </p>
      {(previous || next) && <div className={styles.arrows} role="group" aria-label={"Faire défiler les cartes · " + label}>
        <button type="button" aria-label="Cartes précédentes" disabled={!previous} onClick={() => move(-1)}><ChevronLeft size={17} /></button>
        <button type="button" aria-label="Cartes suivantes" disabled={!next} onClick={() => move(1)}><ChevronRight size={17} /></button>
      </div>}
    </div>}
    {!!count && <ul key={selected ?? "cards"} ref={viewport} className={styles.viewport}
      aria-label={outing ? `Paiements · ${outing.title}` : "Cartes · " + label} tabIndex={previous || next ? 0 : undefined}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      }}>
      {payments ? payments.map(payment => {
        const outside = open?.month && payment.date && payment.date.slice(0, 7) !== open.month;
        return <li key={payment.id}><article className={styles.payment} data-outside-month={outside || undefined}>
          <strong title={payment.label}>{payment.label}</strong><b>{formatMoney(payment.amount)}</b>
          <small>{[payment.date && formatFrenchDate(payment.date, false), payment.role, outside && "Hors mois"].filter(Boolean).join(" · ")}</small>
        </article></li>;
      }) : <>
        {detail?.commute && <li><CommuteCard commute={detail.commute} /></li>}
        {operations.map(operation => <li key={operation.id}><PostOperationCard operation={operation} icon={icon}
          onOpen={operation.outing?.payments?.length ? () => show(operation.id) : undefined} /></li>)}
        {moments?.map(moment => <li key={moment.momentId}><RelatedMomentCard moment={moment} /></li>)}
      </>}
    </ul>}
  </div>;
}
