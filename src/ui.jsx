import React, { useState } from "react";

const CATEGORY_LOOK = {
  Apparel: ["👕", "#fde7ef", "#f9c9d9"],
  Footwear: ["👟", "#e7f0fe", "#c7dcfb"],
  Electronics: ["🎧", "#e9e8fd", "#cfccfa"],
  Home: ["🕯️", "#fdf1e3", "#f8dcbc"],
  Beauty: ["💄", "#fce8f3", "#f6c8e2"],
  Grocery: ["🫒", "#edf6e4", "#d3eabf"],
  Sports: ["🏀", "#fff0e0", "#fdd6ad"],
  Toys: ["🧸", "#fff6d9", "#fbe6a3"],
  Books: ["📚", "#e6f4f1", "#c3e5de"],
  Jewelry: ["💍", "#f3ecfb", "#dfd0f5"],
  Baby: ["🍼", "#e8f6fb", "#c9e9f5"],
  Garden: ["🌱", "#e9f6ea", "#c8e9cb"],
};
export const look = (category) =>
  CATEGORY_LOOK[category] || ["🛍️", "#f1eef6", "#e0d9ec"];

export function Tile({ category, size = "", image, alt = "" }) {
  const [broken, setBroken] = useState(false);
  if (image && !broken)
    return (
      <img
        className={"tile photo " + size}
        src={image}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  const [icon, from, to] = look(category);
  return (
    <div
      className={"tile " + size}
      style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
      aria-hidden="true"
    >
      <span>{icon}</span>
    </div>
  );
}

export const money = (amount, currency) => {
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: currency || "USD",
    }).format(Number(amount));
  } catch {
    return Number(amount).toFixed(2) + " " + (currency || "");
  }
};
export const totalsByCurrency = (lines) =>
  Object.entries(
    lines.reduce((sum, l) => {
      sum[l.currency] = (sum[l.currency] || 0) + l.amount;
      return sum;
    }, {}),
  )
    .map(([currency, amount]) => money(amount, currency))
    .join(" + ");
export const date = (value, timeZone) =>
  value
    ? new Date(value).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone,
      })
    : "";
const STATUS_TONE = {
  PENDING: "amber",
  PAID: "blue",
  FULFILLED: "blue",
  SHIPPED: "violet",
  DELIVERED: "green",
  CANCELLED: "grey",
  REFUNDED: "grey",
  APPROVED: "green",
  SUSPENDED: "amber",
  REJECTED: "red",
  ACTIVE: "green",
  BLOCKED: "red",
  UP: "green",
  DOWN: "red",
  OK: "green",
  WARNING: "amber",
  CRITICAL: "red",
};
export const Badge = ({ status, icon }) => (
  <span className={"badge " + (STATUS_TONE[status] || "grey")}>
    {icon && icon + " "}
    {status.charAt(0) + status.slice(1).toLowerCase()}
  </span>
);
export const formData = (e) => Object.fromEntries(new FormData(e.target));
