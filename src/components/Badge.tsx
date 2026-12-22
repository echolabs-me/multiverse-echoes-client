import type { HTMLAttributes, ReactNode } from 'react';

type BadgeVariant =
  'default' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

// No className or style in the props: either could set the text colour this
// file's table measures (R813.4). The type is the guard
// (tests/badge-props.test.tsx): each is `never`, so a typed object spread into
// the Badge that carries one fails the typecheck too. Neither reaches the span
// when forced past the types: the style is taken out of the props before they
// are spread, and the span's own className comes after them.
interface BadgeProps extends Omit<
  HTMLAttributes<HTMLSpanElement>,
  'className' | 'style'
> {
  className?: never;
  style?: never;
  variant?: BadgeVariant;
  children: ReactNode;
}

// Each tinted variant's text uses its --<colour>-on-tint token; default keeps
// text-text-secondary on bg-surface-raised. Every variant measures at least
// 4.5:1 on its background over each surface in both themes (R783;
// client/tests/badge-contrast.test.ts reads this table). The classes stay
// literal strings for Tailwind's scan.
const variantClasses: Record<BadgeVariant, string> = {
  default: 'bg-surface-raised text-text-secondary',
  accent: 'bg-accent-subtle text-accent-on-tint',
  success: 'bg-success/15 text-success-on-tint',
  warning: 'bg-warning/15 text-warning-on-tint',
  danger: 'bg-danger/15 text-danger-on-tint',
  info: 'bg-info/15 text-info-on-tint',
};

export function Badge({ variant = 'default', children, ...props }: BadgeProps) {
  // A style, or a React 19 `class`, forced past the types is taken out in
  // any case of its name (React sets an unknown prop as an attribute, whose
  // name an HTML element lower-cases); a forced className is overwritten by
  // the span's own, which comes after the spread.
  const spanProps = Object.fromEntries(
    Object.entries(props).filter(
      ([key]) => !['style', 'class'].includes(key.toLowerCase()),
    ),
  ) as HTMLAttributes<HTMLSpanElement>;
  return (
    <span
      {...spanProps}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${variantClasses[variant]}`}
    >
      {children}
    </span>
  );
}
