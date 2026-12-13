"use client";
import Link from "next/link";
import { useId, type ComponentProps, type ReactNode } from "react";

/** The KingsAuth mark: six blocks, two per stroke, on a 76 x 84 grid. */
export function Mark({ width, label = false }: { width: number; label?: boolean }) {
  return (
    <svg viewBox="0 0 76 84" width={width} height={Math.round((width * 84) / 76)} fill="currentColor" {...(label ? { role: "img", "aria-label": "KingsAuth logo" } : { "aria-hidden": true })}>
      <rect x="0" y="0" width="24" height="40" />
      <rect x="0" y="44" width="24" height="40" />
      <rect x="28" y="16" width="24" height="24" />
      <rect x="52" y="0" width="24" height="24" />
      <rect x="28" y="44" width="24" height="24" />
      <rect x="52" y="60" width="24" height="24" />
    </svg>
  );
}

const btnClass = ({ primary, block }: { primary?: boolean; block?: boolean }) => "ka-btn" + (primary ? "" : " ka-btn-secondary") + (block ? " ka-btn-block" : "");

/** The design system's button: filled when primary (one per screen), otherwise the quiet one. */
export function Button({ primary, block, type = "button", ...rest }: { primary?: boolean; block?: boolean } & ComponentProps<"button">) {
  return <button type={type} className={btnClass({ primary, block })} {...rest} />;
}
export function ButtonLink({ primary, block, ...rest }: { primary?: boolean; block?: boolean } & ComponentProps<typeof Link>) {
  return <Link className={btnClass({ primary, block })} {...rest} />;
}

/** A labelled input from the design system, with an optional hint. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: (props: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className="ka-label">{label}</label>
      {children({ id, ...(hint ? { "aria-describedby": id + "-hint" } : {}) })}
      {hint ? <p className="ka-hint" id={id + "-hint"}>{hint}</p> : null}
    </div>
  );
}
export const Input = (props: ComponentProps<"input">) => <input className="ka-input" {...props} />;
export const Select = (props: ComponentProps<"select">) => <select className="ka-input" {...props} />;

/** A message under a form field or at the top of a form. Status colour comes from the design system's .ka-field-error. */
export const ErrorBox = ({ id, message }: { id?: string; message: string }) => (message ? <p className="ka-field-error" id={id} role="alert">{message}</p> : null);
