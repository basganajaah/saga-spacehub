"use client";

import { Eye } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import styles from "@/components/hub.module.css";

type Counts = {
  totalViews: number;
  uniqueVisitorsToday: number;
};

let pendingCountRequest: Promise<Counts> | null = null;

function isCounts(value: unknown): value is Counts {
  if (!value || typeof value !== "object") return false;
  const counts = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(counts.totalViews) &&
    Number.isSafeInteger(counts.uniqueVisitorsToday)
  );
}

function fetchCounts() {
  if (!pendingCountRequest) {
    pendingCountRequest = fetch("/api/visitor-counter", { method: "POST" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Visitor count request failed");
        const value: unknown = await response.json();
        if (!isCounts(value)) {
          throw new Error("Visitor count response is invalid");
        }
        return value;
      })
      .finally(() => {
        pendingCountRequest = null;
      });
  }
  return pendingCountRequest;
}

export default function VisitorCounter() {
  const pathname = usePathname();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;

    void fetchCounts()
      .then((value) => {
        if (active) {
          setCounts(value);
          setUnavailable(false);
        }
      })
      .catch(() => {
        if (active) {
          setUnavailable(true);
        }
      });

    return () => {
      active = false;
    };
  }, [pathname]);

  const totalViews =
    counts === null ? (unavailable ? "-" : "...") : counts.totalViews.toLocaleString();
  const label =
    counts === null
      ? unavailable
        ? "Visitor count unavailable"
        : "Visitor count loading"
      : `${counts.totalViews.toLocaleString()} total visits; ${counts.uniqueVisitorsToday.toLocaleString()} unique visitors today (Asia/Jakarta)`;

  return (
    <span
      className={styles.visitorCounter}
      title={label}
      aria-label={label}
      aria-live="polite"
    >
      <Eye size={14} strokeWidth={1.75} aria-hidden="true" />
      <span>{totalViews}</span>
    </span>
  );
}
