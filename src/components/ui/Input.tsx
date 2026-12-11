import { InputHTMLAttributes, forwardRef } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: string;
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ error, className = "", ...props }, ref) => {
    const borderColor = error ? "border-danger" : "border-line";
    const focusBorder = error
      ? "focus:border-danger focus:ring-2 focus:ring-danger/30"
      : "focus:border-accent focus:ring-2 focus:ring-accent/40";

    return (
      <div className="w-full">
        <input
          ref={ref}
          aria-invalid={error ? true : undefined}
          className={`w-full text-[15px] px-4 py-3 rounded-2xl border ${borderColor} bg-card text-foreground placeholder:text-faint outline-none ${focusBorder} transition-colors ${className}`}
          {...props}
        />
        {error && (
          <p className="mt-1 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = "Input";

export { Input };
export type { InputProps };
