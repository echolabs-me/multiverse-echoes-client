/**
 * The Badge takes no `className` or `style` (R813.4): either could set the
 * text colour that `badge-contrast.test.ts` measures in the Badge's own
 * table. The `@ts-expect-error` lines are the test: `npm run typecheck`
 * reads this file (`tsconfig.test.json` includes `tests`), and each line
 * fails the typecheck with "Unused '@ts-expect-error' directive" if the
 * Badge's props accept the prop again.
 */
import type { ComponentProps } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Badge } from '../src/components/Badge.tsx';

type BadgeProps = ComponentProps<typeof Badge>;

export const classed: BadgeProps = {
  children: 'classed',
  // @ts-expect-error -- the Badge takes no className
  className: 'text-danger',
};

export const styled: BadgeProps = {
  children: 'styled',
  // @ts-expect-error -- the Badge takes no style
  style: { color: 'red' },
};

// A typed object that carries a style fails the typecheck when spread into
// the Badge, since the Badge's style is `never`.
const typedStyle = { children: 'typed', style: { color: 'red' } };
// @ts-expect-error -- a typed spread may not carry a style
export const typedSpread = <Badge {...typedStyle} />;
const typedClass = { children: 'typed', className: 'text-danger' };
// @ts-expect-error -- a typed spread may not carry a className
export const typedClassSpread = <Badge {...typedClass} />;

/** A style forced past the types, as an untyped caller would pass one. */
const forcedStyle = {
  children: 'forced',
  style: { color: 'red' },
} as unknown as BadgeProps;

/** A React 19 `class` forced past the types. */
function forcedClass(value: string | undefined): BadgeProps {
  return { children: 'forced class', class: value } as unknown as BadgeProps;
}

describe("the Badge's props (R813.4)", () => {
  it('drops a style or class forced past the types in any case of its name', () => {
    const forced = {
      children: 'forced case',
      STYLE: 'color: red',
      Class: 'text-white',
    } as unknown as BadgeProps;
    const { rerender } = render(<Badge variant="danger" {...forced} />);
    const span = screen.getByText('forced case');
    const own = span.className;
    expect(own).toContain('bg-danger/15 text-danger-on-tint');
    expect(span.getAttribute('style')).toBeNull();
    const changed = { ...forced, Class: 'text-black' } as unknown as BadgeProps;
    rerender(<Badge variant="danger" {...changed} />);
    expect(span.className).toBe(own);
    expect(span.getAttribute('style')).toBeNull();
  });

  it('drops a class forced past the types, on every render', () => {
    const { rerender } = render(
      <Badge variant="danger" {...forcedClass('text-danger')} />,
    );
    const span = screen.getByText('forced class');
    const own = span.className;
    expect(own).toContain('bg-danger/15 text-danger-on-tint');
    rerender(<Badge variant="danger" {...forcedClass('text-white')} />);
    expect(span.className).toBe(own);
    rerender(<Badge variant="danger" {...forcedClass(undefined)} />);
    expect(span.className).toBe(own);
  });

  it('drops a style forced past the types', () => {
    render(<Badge variant="danger" {...forcedStyle} />);
    const span = screen.getByText('forced');
    expect(span.getAttribute('style')).toBeNull();
    expect(span.style.color).toBe('');
  });

  it('renders the variant pair, and a class forced past the types never reaches the span', () => {
    render(
      <>
        <Badge variant="danger">plain</Badge>
        <Badge variant="danger" {...classed} />
      </>,
    );
    const plain = screen.getByText('plain').className;
    expect(plain).toContain('bg-danger/15 text-danger-on-tint');
    // The span's own className comes after the spread props.
    expect(screen.getByText('classed').className).toBe(plain);
  });
});
