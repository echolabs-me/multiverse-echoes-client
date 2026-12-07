import type { HTMLAttributes, ReactNode } from 'react';

type BadgeVariant =
  'default' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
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

export function Badge({
  variant = 'default',
  children,
  className = '',
  ...props
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${variantClasses[variant]} ${className}`}
      {...props}
    >
      {children}
    </span>
  );
}
