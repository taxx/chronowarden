import type {
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

import { cn } from '@/lib/utils';

const control =
  'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm transition-colors ' +
  'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50';

export function Input({
  className,
  type,
  min,
  inputMode,
  onKeyDown,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  const isNumber = type === 'number';
  return (
    <input
      type={type}
      min={isNumber ? (min ?? 0) : min}
      inputMode={isNumber ? (inputMode ?? 'numeric') : inputMode}
      onKeyDown={(event) => {
        // Every number in the app is a non-negative amount of minutes.
        if (isNumber && ['-', '+', 'e', 'E'].includes(event.key)) {
          event.preventDefault();
        }
        onKeyDown?.(event);
      }}
      className={cn(control, 'h-10', className)}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(control, 'min-h-20', className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(control, 'h-10', className)} {...props}>
      {children}
    </select>
  );
}

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-sm font-medium leading-none', className)} {...props} />;
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="relative flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? (
        <p
          aria-live="polite"
          className="absolute left-0 right-0 top-full z-10 leading-4 text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
