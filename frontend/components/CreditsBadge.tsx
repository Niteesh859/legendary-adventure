"use client";

// The credit pill in the top bar and its hover card: balance, held credits and the last few ledger entries.
// The card opens on hover and on keyboard focus. It also says when a Sound effect or Music clip was charged extra
// for its length (last_overage) and when the balance is below zero; a balance below zero is marked on the pill.

import Link from "next/link";
import { useReducer } from "react";
import { fmtCredits } from "@/lib/api";
import { balanceNegative, balanceNotes } from "@/lib/audio";
import { SUPPORTS } from "@/lib/config";
import {
  LEDGER_LABELS,
  NO_CREDITS,
  deltaText,
  useCredits,
} from "@/lib/credits";
import { fullTime, relTime } from "@/lib/format";
import { FadedText, cx } from "./ui";

export default function CreditsBadge() {
  const { balance, recent } = useCredits();
  // Re-render the card when it opens, so the relative times are fresh.
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  const available = balance?.available;
  const held = balance?.reserved ?? 0;
  const hasHeld = Number(held) > 0;
  const negative = balanceNegative(available);
  const notes = balanceNotes(balance);

  return (
    <div
      className={cx("credits", hasHeld && "holding", negative && "negative")}
      id="credits"
      onMouseEnter={refresh}
    >
      <button
        type="button"
        className="credits-btn"
        aria-describedby="credits-card"
        id="credits-btn"
        onFocus={refresh}
      >
        <svg>
          <use href="#i-coin" />
        </svg>
        <span className="credits-num" id="credits-balance">
          {balance ? fmtCredits(available) : "–"}
        </span>
        <span className="credits-unit">credits</span>
        {notes.length ? (
          <svg className="credits-alert" aria-hidden="true">
            <use href="#i-alert" />
          </svg>
        ) : null}
      </button>
      <div className="credits-card" id="credits-card" role="tooltip">
        <div className="cc-row cc-balance">
          <span>Available</span>
          <strong className={negative ? "negative" : ""}>
            {balance ? fmtCredits(available) : "–"}
          </strong>
        </div>
        <div className="cc-row">
          <span>Reserved</span>
          <strong className={hasHeld ? "held" : ""}>{fmtCredits(held)}</strong>
        </div>
        {notes.length ? (
          <div className="cc-alert" id="credits-notes">
            {notes.map((text) => (
              <p key={text}>{text}</p>
            ))}
          </div>
        ) : null}
        <p className="cc-note">
          {balance && !Number(available) && !hasHeld
            ? NO_CREDITS
            : hasHeld
              ? "Held while a generation runs. You are charged for the audio made, and the rest comes back."
              : "Credits are held here while a generation runs."}
        </p>
        {SUPPORTS.creditHistory ? (
          <h3 className="cc-title">Recent activity</h3>
        ) : (
          <FadedText text="Recent activity" as="h3" className="cc-title" />
        )}
        {SUPPORTS.creditHistory ? (
          recent.length ? (
            <ul className="tx-list">
              {recent.map((e: any, i: number) => (
                <li key={e.id ?? i} className="tx">
                  <span className="tx-label">
                    {LEDGER_LABELS[e.kind] || e.kind}
                    <time
                      dateTime={e.created_at}
                      title={fullTime(e.created_at)}
                    >
                      {relTime(e.created_at)}
                    </time>
                  </span>
                  <span
                    className={`tx-amount ${Number(e.available_delta) > 0 ? "in" : "out"}`}
                  >
                    {deltaText(e)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cc-note">No activity yet.</p>
          )
        ) : (
          <FadedText
            text="Credit history is not available yet."
            as="p"
            className="cc-note"
          />
        )}
        <p>
          <Link href="/settings/credits">
            {SUPPORTS.creditHistory ? "See all credit activity" : "See credits"}
          </Link>
        </p>
      </div>
    </div>
  );
}
