// A small syntax highlighter for the code in the docs and on the landing page.
// It marks tokens with classes (tok-k keyword, tok-s string, tok-n number,
// tok-c comment, tok-p punctuation, tok-f function, tok-a property); the
// design system draws them with weight, opacity and italics, never hue.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const JS_KEYWORDS = new Set("import export from default const let var function return if else for while of in await async new class extends type interface as typeof true false null undefined throw try catch finally switch case break continue this satisfies".split(" "));
const SQL_KEYWORDS = new Set("select from where insert into values update set delete create table index unique primary key not null default references on and or order by limit alter add drop if exists text integer bigint boolean timestamptz serial".split(" "));
const SH_KEYWORDS = new Set("npm npx node cd export if then fi for do done echo curl cp mv git docker".split(" "));

type Rule = [RegExp, string | ((m: string) => string)];

function run(code: string, rules: Rule[]): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    let hit = false;
    for (const [re, cls] of rules) {
      re.lastIndex = i;
      const m = re.exec(code);
      if (m && m.index === i && m[0].length) {
        const c = typeof cls === "function" ? cls(m[0]) : cls;
        out += c ? `<span class="${c}">${esc(m[0])}</span>` : esc(m[0]);
        i += m[0].length;
        hit = true;
        break;
      }
    }
    if (!hit) { out += esc(code[i]); i++; }
  }
  return out;
}

const js: Rule[] = [
  [/\/\/[^\n]*|\/\*[\s\S]*?\*\//y, "tok-c"],
  [/`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y, "tok-s"],
  [/\b\d[\d_.]*\b/y, "tok-n"],
  [/[A-Za-z_$][\w$]*(?=\s*\()/y, (m) => (JS_KEYWORDS.has(m) ? "tok-k" : "tok-f")],
  [/[A-Za-z_$][\w$]*(?=\s*:)/y, "tok-a"],
  [/[A-Za-z_$][\w$]*/y, (m) => (JS_KEYWORDS.has(m) ? "tok-k" : "")],
  [/[{}()[\];,.<>=+\-*/!?:|&]+/y, "tok-p"],
];
const json: Rule[] = [
  [/"(?:\\.|[^"\\\n])*"(?=\s*:)/y, "tok-a"],
  [/"(?:\\.|[^"\\\n])*"/y, "tok-s"],
  [/-?\b\d[\d.eE+-]*\b/y, "tok-n"],
  [/\b(?:true|false|null)\b/y, "tok-k"],
  [/[{}[\],:]+/y, "tok-p"],
];
const sh: Rule[] = [
  [/#[^\n]*/y, "tok-c"],
  [/"(?:\\.|[^"\\])*"|'[^']*'/y, "tok-s"],
  [/--?[A-Za-z][\w-]*/y, "tok-a"],
  [/\$\w+|\$\{[^}]*\}/y, "tok-a"],
  [/[A-Za-z_][\w./-]*/y, (m) => (SH_KEYWORDS.has(m) ? "tok-k" : "")],
  [/[|&;<>=]+/y, "tok-p"],
];
const sql: Rule[] = [
  [/--[^\n]*/y, "tok-c"],
  [/'(?:''|[^'])*'/y, "tok-s"],
  [/\b\d+\b/y, "tok-n"],
  [/[A-Za-z_]+/y, (m) => (SQL_KEYWORDS.has(m.toLowerCase()) ? "tok-k" : "")],
  [/[(),;.*=]+/y, "tok-p"],
];
const env: Rule[] = [
  [/#[^\n]*/y, "tok-c"],
  [/^[A-Z_][A-Z0-9_]*(?==)/my, "tok-a"],
  [/[=]/y, "tok-p"],
];

const byLang: Record<string, Rule[]> = {
  ts: js, tsx: js, js: js, jsx: js, mjs: js, javascript: js, typescript: js, json: json, jsonc: json,
  sh: sh, bash: sh, shell: sh, terminal: sh, sql: sql, env: env,
};

/** HTML for the code, with token classes. Unknown languages come back plain, escaped. */
export function highlight(code: string, lang: string): string {
  const rules = byLang[lang.toLowerCase()];
  return rules ? run(code, rules) : esc(code);
}
