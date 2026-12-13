import type * as React from 'react';

/** Primary is the one main action per screen; secondary is quiet; outline is for KingsChat and equal-weight choices. */
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'secondary' | 'outline'; block?: boolean }
export declare function Button(props: ButtonProps): React.ReactElement;

export interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> { label?: string; hint?: string }
export declare function TextField(props: TextFieldProps): React.ReactElement;

/** The six-block mark, with or without the lowercase wordmark. Takes the current text color. */
export interface LogoProps { size?: number; wordmark?: boolean; className?: string }
export declare function Logo(props: LogoProps): React.ReactElement;

/** Mono, capitals, muted: "01 / Logo". */
export interface SectionLabelProps { number?: string; children?: React.ReactNode; className?: string }
export declare function SectionLabel(props: SectionLabelProps): React.ReactElement;

export interface FeatureGridProps { items: { title: string; description: string }[]; className?: string }
export declare function FeatureGrid(props: FeatureGridProps): React.ReactElement;

export interface SignInCardProps { title?: string; description?: string; email?: boolean; onKingsChat?: () => void; onEmail?: () => void; className?: string; style?: React.CSSProperties }
export declare function SignInCard(props: SignInCardProps): React.ReactElement;

export interface CodePanelProps { title?: string; code?: string; children?: React.ReactNode; className?: string }
export declare function CodePanel(props: CodePanelProps): React.ReactElement;

export interface TopBarProps { links?: string[]; current?: string; className?: string }
export declare function TopBar(props: TopBarProps): React.ReactElement;

declare global { interface Window { KingsAuth: { Button: typeof Button; TextField: typeof TextField; Logo: typeof Logo; SectionLabel: typeof SectionLabel; FeatureGrid: typeof FeatureGrid; SignInCard: typeof SignInCard; CodePanel: typeof CodePanel; TopBar: typeof TopBar } } }
