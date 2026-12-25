import type { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

/** One look for every text control; pair with <label className={labelClass}>. */
export const controlClass =
  "focus-ring w-full rounded-xl border border-line bg-raised px-3 py-2.5 text-sm text-ink placeholder:text-faint disabled:cursor-not-allowed disabled:opacity-60";

export const labelClass = "block text-sm font-semibold text-ink-soft";

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${controlClass} ${className}`} {...props} />;
}

export function Textarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${controlClass} leading-6 ${className}`} {...props} />;
}

export function Select({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${controlClass} ${className}`} {...props} />;
}
