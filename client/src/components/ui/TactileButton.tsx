import React from 'react';
import { Link } from 'react-router-dom';

type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost';
type ButtonSize = 'sm' | 'md' | 'lg';

interface SharedProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: React.ReactNode;
}

type ButtonProps = SharedProps &
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    to?: never;
  };

type LinkButtonProps = SharedProps & {
  to: string;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  'aria-label'?: string;
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-ink text-paper border border-ink shadow-tactile-ink hover:bg-[#292524] active:shadow-none',
  accent:
    'bg-terracotta text-paper border border-[#B03D1D] shadow-tactile-accent hover:bg-terracotta-hover active:shadow-none',
  secondary:
    'bg-stone-surface text-ink border border-stone-strong shadow-tactile-sm hover:bg-stone-deep active:shadow-none',
  ghost:
    'bg-transparent text-ink border border-transparent hover:bg-stone-surface hover:border-stone-line',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'px-3.5 py-2 text-xs rounded-lg gap-1.5',
  md: 'px-5 py-2.5 text-sm rounded-xl gap-2',
  lg: 'px-6 py-3.5 text-sm sm:text-base rounded-xl gap-2.5',
};

export const TactileButton: React.FC<ButtonProps | LinkButtonProps> = (props) => {
  const { variant = 'primary', size = 'md', className = '', children } = props;

  const baseClasses = [
    'tactile-btn inline-flex items-center justify-center font-semibold tracking-tight',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-terracotta focus-visible:ring-offset-2 focus-visible:ring-offset-paper',
    'disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className,
  ].join(' ');

  if ('to' in props && typeof props.to === 'string') {
    const { to, onClick, 'aria-label': ariaLabel } = props;
    return (
      <Link to={to} onClick={onClick} aria-label={ariaLabel} className={baseClasses}>
        {children}
      </Link>
    );
  }

  const { variant: _v, size: _s, className: _c, children: _ch, ...buttonRest } = props;
  return (
    <button type={buttonRest.type || 'button'} className={baseClasses} {...buttonRest}>
      {children}
    </button>
  );
};
