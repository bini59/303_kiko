import { HTMLAttributes, forwardRef } from "react";

type CardPadding = "none" | "sm" | "md";

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: "p-0",
  sm: "p-4",
  md: "p-6",
};

const HAS_BASE_PADDING_RE = /(?:^|\s)!?p-(?:\d|px\b|\[)/;

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  // ponytail: 손그림 tape/tack 장식은 미니멀 디자인에서 제거됨. prop은 호출부 호환을 위해 남기되 무시한다.
  decoration?: "tape" | "tack" | "none";
  padding?: CardPadding;
}

const Card = forwardRef<HTMLDivElement, CardProps>(
  (
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    { decoration = "none", padding, className = "", children, ...props },
    ref
  ) => {
    const paddingClass =
      padding !== undefined
        ? PADDING_CLASSES[padding]
        : HAS_BASE_PADDING_RE.test(className)
          ? ""
          : PADDING_CLASSES.md;

    const classes = [
      "bg-card border border-line rounded-[18px] shadow-card",
      paddingClass,
      className,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <div ref={ref} className={classes} {...props}>
        {children}
      </div>
    );
  }
);

Card.displayName = "Card";

export { Card };
export type { CardPadding, CardProps };
