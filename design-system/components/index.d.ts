import type * as React from 'react';

/** Primary is the one main action per screen; secondary is quiet; outline is for KingsChat and equal-weight choices. */
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost'; block?: boolean }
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

export type Kind = 'note' | 'tip' | 'warning' | 'danger' | 'success';
export declare function AnnouncementBar(props: { href?: string; linkText?: string; children?: React.ReactNode; className?: string }): React.ReactElement;
export declare function VersionBadge(props: { version: string; href?: string; className?: string }): React.ReactElement;
export declare function Badge(props: { kind?: 'neutral' | 'solid' | 'quiet' | 'success' | 'warning' | 'danger'; children?: React.ReactNode; className?: string }): React.ReactElement;
export declare function Chip(props: { onClick?: () => void; pressed?: boolean; children?: React.ReactNode; className?: string }): React.ReactElement;
export declare function Callout(props: { kind?: Kind; title?: string; children?: React.ReactNode; className?: string }): React.ReactElement;
export declare function Breadcrumbs(props: { items: { label: string; href?: string }[]; className?: string }): React.ReactElement;
export declare function PrevNext(props: { prev?: { href: string; title: string }; next?: { href: string; title: string }; className?: string }): React.ReactElement;
export declare function Tabs(props: { tabs: { id: string; label: string; content: React.ReactNode }[]; label?: string; initial?: string; value?: string; onChange?: (id: string) => void; className?: string }): React.ReactElement;
export declare function Dialog(props: { open: boolean; onClose: () => void; title: string; footer?: React.ReactNode; children?: React.ReactNode; className?: string }): React.ReactElement | null;
export declare function Drawer(props: { open: boolean; onClose: () => void; title?: string; side?: 'left' | 'right'; children?: React.ReactNode; className?: string }): React.ReactElement | null;
export declare function SearchDialog(props: { open: boolean; onClose: () => void; results?: { page: string; title: string; text?: string; href: string }[] }): React.ReactElement | null;
export declare function Toast(props: { items: { id: number | string; text: string; kind?: 'neutral' | 'success' | 'warning' | 'danger' }[]; onDismiss?: (id: number | string) => void }): React.ReactElement;
export declare function EmptyState(props: { title: string; text?: string; action?: React.ReactNode; className?: string }): React.ReactElement;
export declare function Skeleton(props: { width?: string | number; height?: string | number; className?: string }): React.ReactElement;
export declare function Sidebar(props: { groups: { title: string; open?: boolean; items: { label: string; href: string }[] }[]; current?: string; label?: string; className?: string }): React.ReactElement;
export declare function ProjectSwitcher(props: { projects: { id: string; name: string; href: string }[]; current?: string; className?: string }): React.ReactElement;
export declare function Table(props: { columns: { key: string; label: string; num?: boolean }[]; rows: Record<string, React.ReactNode>[]; label?: string; className?: string }): React.ReactElement;
export declare function Stat(props: { label: string; value: React.ReactNode; hint?: string; className?: string }): React.ReactElement;
export declare function Marquee(props: { items: string[]; label?: string; reverse?: boolean; className?: string }): React.ReactElement;
export declare function MockupCard(props: { title?: string; decorative?: boolean; children?: React.ReactNode; className?: string }): React.ReactElement;

declare global { interface Window { KingsAuth: { Button: typeof Button; TextField: typeof TextField; Logo: typeof Logo; SectionLabel: typeof SectionLabel; FeatureGrid: typeof FeatureGrid; SignInCard: typeof SignInCard; CodePanel: typeof CodePanel; TopBar: typeof TopBar } } }
