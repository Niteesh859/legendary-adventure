"use client";

// A read-only paragraph with expression tokens (<laugh>, <short pause>) drawn as pills, for take and clip cards.
// Same markup as lib/tokens.ts tokenNode.

import { Fragment } from "react";
import { tagIcon, tagTone, tokenParts } from "@/lib/tokens";
import { Icon } from "./ui";

export default function TokenText({
  text,
  className,
  title,
}: {
  text: string | null | undefined;
  className?: string;
  title?: string;
}) {
  return (
    <p className={className} title={title}>
      {tokenParts(text).map((part, i) =>
        typeof part === "string" ? (
          <Fragment key={i}>{part}</Fragment>
        ) : (
          <span
            key={i}
            className={`tok tok-${tagTone(part.tag)}`}
            contentEditable={false}
            data-tag={part.tag}
            title={`<${part.tag}>`}
          >
            <Icon name={tagIcon(part.tag)} />
            {part.tag}
          </span>
        ),
      )}
    </p>
  );
}
