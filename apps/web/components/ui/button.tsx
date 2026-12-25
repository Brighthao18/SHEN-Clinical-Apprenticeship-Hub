import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "soft" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const base =
  "focus-ring inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-jade text-white hover:bg-jade-strong",
  secondary: "border border-line bg-raised text-ink-soft hover:border-line-strong",
  soft: "border border-jade-line bg-jade-tint text-accent-strong hover:bg-jade-soft",
  ghost: "text-muted hover:bg-sunken-strong hover:text-ink",
  danger: "border border-red-300 bg-raised text-red-700 hover:bg-red-50",
};

const sizes: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-xs",
  md: "px-4 py-2.5 text-sm",
  lg: "px-5 py-3 text-sm",
};

/**
 * Class string for anything that should look like a button — use it on a
 * <Link> so navigation and actions share one look.
 */
export function buttonClass({
  variant = "secondary",
  size = "md",
  className = "",
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return `${base} ${variants[variant]} ${sizes[size]}${className ? ` ${className}` : ""}`;
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={buttonClass({ variant, size, className })} {...props} />;
}
