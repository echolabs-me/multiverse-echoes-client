import { firstGrapheme } from '../lib/firstGrapheme.ts';

interface AvatarProps {
  src?: string;
  alt: string;
  fallback?: string;
  size?: 'sm' | 'md' | 'lg';
}

const sizeClasses = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
};

function getInitials(name: string): string {
  // `alt` is typed a string, but an untyped response can leave it absent.
  if (!name) return '?';
  const initials = name
    .split(/\s+/)
    .map((word) => firstGrapheme(word))
    .filter((initial): initial is string => initial !== undefined)
    .slice(0, 2)
    .join('');
  return initials === '' ? '?' : initials.toUpperCase();
}

export function Avatar({ src, alt, fallback, size = 'md' }: AvatarProps) {
  const initials = fallback ?? getInitials(alt);

  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        className={`rounded-full object-cover ${sizeClasses[size]}`}
      />
    );
  }

  return (
    <div
      className={`flex items-center justify-center rounded-full bg-accent-subtle font-medium text-accent-on-tint ${sizeClasses[size]}`}
      role="img"
      aria-label={alt}
    >
      {initials}
    </div>
  );
}
