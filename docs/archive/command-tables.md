# Command tables of the old After view

Up to commit `c875198`, Galley typeset every edited sentence in After itself. The new PDF was used only for figures, tables, display equations and the numbers of new citations. To get the words right it had to know what each TeX command prints. These are the tables and rules it used, together with the cases they were tried on. Many of them were added after trying 18 papers from arXiv and conference proceedings.

After now takes a paragraph from the new PDF whenever it contains anything beyond plain text, common formatting and standard math (see `ordinary` in `src/renderer/formula.ts` and `src/renderer/proof.ts`). So nothing here needs to grow any more. If that approach is ever dropped, start from this page instead of finding the cases again.

The app still uses part of this: the list of changes, the options, finding a sentence on the page, and After while the new PDF is being built. The copies below are frozen as they were at `c875198` and aren't kept in step with the code.

## Commands in text

Commands that print nothing themselves:

```ts
const HIDDEN = /^(?:text(?:normal|up|md|rm)?|[mhf]box|(?:foot)?notesize|scriptsize|tiny|small|normalsize|[lL]arge|LARGE|huge|Huge|(?:no)?indent|centering|raggedright|par|left|right|protect|xspace|caption|captionof|title|author|date|footnotetext|thanks|newline|linebreak|pagebreak|clearpage|newpage|(?:big|med|small)skip|leavevmode|[hv]fill|rm|rmfamily|normalfont|mdseries|upshape|selectfont|allowbreak|nobreak|relax|unskip|ignorespaces|maketitle|and)$/
export const silent = (p: string) => /^\\[,;:!/@-]$/.test(p) || (p[0] === '\\' && HIDDEN.test(p.slice(1).replace(/\*$/, '')))
```

Commands that change the look of what follows. The short names are CSS classes: `tb` bold, `ti` italic, `tc` small caps, `tt` typewriter, `ts` sans serif, `tu` underlined, `tn` footnote, `tp` superscript, `tq` subscript, `th` heading.

```ts
export const LOOKS: Record<string, string> = {
  textbf: 'tb', textit: 'ti', emph: 'ti', textsl: 'ti', textsc: 'tc', texttt: 'tt', textsf: 'ts', underline: 'tu', uline: 'tu', footnote: 'tn', url: 'tt', nolinkurl: 'tt', path: 'tt', textsuperscript: 'tp', textsubscript: 'tq',
  part: 'th', chapter: 'th', section: 'th', subsection: 'th', subsubsection: 'th', paragraph: 'th', subparagraph: 'th'
}
export const SWITCHES: Record<string, string> = { bf: 'tb', bfseries: 'tb', it: 'ti', itshape: 'ti', em: 'ti', sl: 'ti', slshape: 'ti', sc: 'tc', scshape: 'tc', tt: 'tt', ttfamily: 'tt', sf: 'ts', sffamily: 'ts' }
```

Commands and spellings that print a character:

```ts
export const SPECIAL: Record<string, string> = {
  '``': '“', "''": '”', '---': '—', '--': '–', '\\%': '%', '\\&': '&', '\\$': '$', '\\#': '#', '\\_': '_', '\\{': '{', '\\}': '}', '\\ ': ' ', '\\\n': ' ', '\\\\': ' ',
  '\\ldots': '…', '\\dots': '…', '\\textemdash': '—', '\\textendash': '–', '\\S': '§', '\\P': '¶', '\\quad': ' ', '\\qquad': ' ',
  '\\ss': 'ß', '\\o': 'ø', '\\O': 'Ø', '\\ae': 'æ', '\\AE': 'Æ', '\\oe': 'œ', '\\OE': 'Œ', '\\aa': 'å', '\\AA': 'Å', '\\l': 'ł', '\\L': 'Ł', '\\i': 'ı',
  '\\TeX': 'TeX', '\\LaTeX': 'LaTeX', '\\copyright': '©', '\\textregistered': '®', '\\texttrademark': '™', '\\textdegree': '°', '\\textasciitilde': '~', '\\textbackslash': '\\', '\\textbar': '|', '\\textless': '<', '\\textgreater': '>',
  '\\textquotedblleft': '“', '\\textquotedblright': '”', '\\textquoteleft': '‘', '\\textquoteright': '’', '\\lq': '‘', '\\rq': '’', '\\textquotesingle': "'", '\\textquotedbl': '"', '\\textellipsis': '…', '\\textbullet': '•', '\\textperiodcentered': '·',
  '\\textunderscore': '_', '\\slash': '/', '\\nobreakspace': ' ', '\\dag': '†', '\\ddag': '‡', '\\pounds': '£', '\\euro': '€', '\\texteuro': '€',
  '\\textmu': 'µ', '\\textohm': 'Ω', '\\texttimes': '×', '\\textpm': '±', '\\textminus': '−', '\\textdollar': '$', '\\textpercent': '%', '\\textasciicircum': '^', '\\textbraceleft': '{', '\\textbraceright': '}', '\\textsection': '§', '\\textparagraph': '¶', '\\textdagger': '†', '\\textdaggerdbl': '‡',
  '\\textrightarrow': '→', '\\textleftarrow': '←', '\\textuparrow': '↑', '\\textdownarrow': '↓', '\\checkmark': '✓'
}
```

Accents, as in `\"o` and `\v{c}`:

```ts
const ACCENTS: Record<string, string> = { "'": '\u0301', '`': '\u0300', '"': '\u0308', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030c', H: '\u030b', c: '\u0327', k: '\u0328', r: '\u030a', b: '\u0331', d: '\u0323' }
const SIGN = /\\(['`"^~=.])\s*(?:\{\s*\\?([a-zA-Z])\s*\}|\\?([a-zA-Z]))/g
const LETTER = /\\([uvHckrbd])(?:\s*\{\s*\\?([a-zA-Z])\s*\}| +([a-zA-Z]))/g
const accent = (_: string, a: string, x?: string, y?: string) => ((x ?? y ?? '') + ACCENTS[a]).normalize('NFC')
```

Check marks, crosses and circled numbers from pifont:

```ts
const ding = (n: number) => (n === 51 || n === 52 ? '✓' : n > 52 && n < 57 ? '✗' : n > 171 && n < 182 ? String.fromCodePoint(0x2460 + n - 172) : n > 181 && n < 192 ? String.fromCodePoint(0x2776 + n - 182) : '')
```

## Taken out or rewritten before typesetting

Lengths and counters, image descriptions, addresses and footnotes are found with these:

```ts
export const SETTING = /\\(?:set|addto)(?:length|counter)\*?\s*(?:\{[^{}]*\}|\\[a-zA-Z]+)\s*\{[^{}]*\}/g
export const ALT = /\\Description\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]|\{[^{}]*\})*\}/g
export const ADDRESS = /\\(?:url|nolinkurl|path|href)\*?\s*\{[^{}]*\}/g
export const FOOTNOTE = /\\footnote(?:text)?\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*\}/g
```

Then the rest is cleaned up in this order. `beyond` leaves math, citations and addresses alone.

```ts
const KEPT = new RegExp(`${MATH.source}|\\\\(?!href|hyperref)[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\\*?(?:\\[[^\\]]*\\])*\\{[^{}]*\\}|\\\\(?:url|nolinkurl|path)\\*?\\s*\\{[^{}]*\\}`, 'g')
export const tidied = (text: string) =>
  beyond(text, (s) =>
    s
      .replace(/\\(?:begin|end)\s*\{(?:itemize|enumerate|description|quote|quotation|abstract|center|flushleft|flushright)\*?\}(?:\[[^\]]*\])?[ \t]*\n?/g, '')
      .replace(/\\(?:label|index|[hv]space\*?|(?:text|page|row|cell)?color)\s*(?:\[[^\]]*\])?\{[^{}]*\}/g, '')
      .replace(SETTING, '')
      .replace(/\\(?:href|hypertarget|hyperlink)\s*\{[^{}]*\}/g, '')
      .replace(/\\hyperref\s*\[[^\]]*\]/g, '')
      .replace(/\\footnotemark(?:\[[^\]]*\])?/g, '')
      // 目录和页眉里用的短标题
      .replace(/(\\(?:title|author|part|chapter|(?:sub)*(?:section|paragraph)|caption|footnote(?:text)?)\*?)\s*\[[^\]]*\](?=\s*\{)/g, '$1')
      .replace(ALT, '')
      .replace(/\\isotope\s*(?:\[([^\]]*)\])?(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g, (_, a = '', z = '', x) => `$^{${a}}_{${z}}\\mathrm{${x}}$`)
      .replace(/\\item\s*\[([^\]]*)\]/g, '\\item {\\bf $1}')
      .replace(SIGN, accent)
      .replace(LETTER, accent)
      .replace(/\\ding\s*\{(\d+)\}/g, (_, n) => ding(Number(n)))
      .replace(/``|''|---|--/g, (m) => SPECIAL[m])
      .replace(/\{,\}/g, ','),
    KEPT
  )
```

## Math

Commands from packages that KaTeX doesn't have:

```ts
export const KATEX: Record<string, string> = {
  '\\ensuremath': '#1', '\\xspace': '', '\\bigskip': '', '\\mbox': '\\text{#1}', '\\textsc': '\\text{#1}',
  '\\mathds': '\\mathbb{#1}', '\\mathbbm': '\\mathbb{#1}', '\\mathbbmss': '\\mathbb{#1}', '\\mathpzc': '\\mathcal{#1}',
  '\\nicefrac': '{#1}/{#2}', '\\sfrac': '{#1}/{#2}', '\\num': '{#1}', '\\unit': '\\mathrm{#1}', '\\si': '\\mathrm{#1}', '\\SI': '{#1}\\,\\mathrm{#2}', '\\qty': '{#1}\\,\\mathrm{#2}',
  '\\textmu': '\\mu', '\\upmu': '\\mu', '\\upsigma': '\\sigma', '\\uprho': '\\rho', '\\Hat': '\\hat', '\\Bar': '\\bar', '\\Tilde': '\\tilde', '\\Vec': '\\vec'
}
```

If a formula still fails, a command in capitals such as `\NP` or `\EXPSPACE` is printed as its name in `\mathsf`, and the formula is tried again, up to six times.

## Commands the paper defines

`src/shared/macros.ts` reads the definitions from the paper and its style files and puts them in place of the command. These are the forms it knows, and the definitions it leaves alone because their result depends on running TeX:

```ts
const NAME = String.raw`(?:\{\s*\\([a-zA-Z]+)\s*\}|\\([a-zA-Z]+))`
const FORMS = [
  new RegExp(String.raw`\\(?:(?:(?:re)?new|provide)command|DeclareRobustCommand)\*?\s*${NAME}\s*(?:\[(\d)\])?\s*(?:\[([^\]]*)\])?\s*(?=\{)`, 'y'),
  /\\(?:[egx]?def)\s*(?:\\([a-zA-Z]+))()\s*((?:#\d)*)\s*(?=\{)/y,
  new RegExp(String.raw`\\DeclareMathOperator(\*?)\s*${NAME}\s*(?=\{)`, 'y'),
  new RegExp(String.raw`\\DeclarePairedDelimiter\s*${NAME}\s*(?=\{)`, 'y'),
  new RegExp(String.raw`\\(?:New|Renew|Provide|Declare)DocumentCommand\s*${NAME}\s*\{([\sm]*)\}\s*(?=\{)`, 'y'),
  /\\let\s*\\([a-zA-Z]+)\s*=?\s*(\\[a-zA-Z]+)/y
]
const RUNS = /@|\\(?:if|else|fi|or|expandafter|csname|[egx]?def|let|(?:re)?newcommand|(?:begin|end)group|[be]group|aftergroup|futurelet|global|advance|catcode|the|write|read|input|setcounter|newif|(?:Class|Package|Generic)(?:Error|Warning|Info))(?![a-z])|\\begin\{(?!array|cases|[a-zA-Z]*matrix|aligned|gathered|split)/
```

## What counts as a figure rather than a sentence

```ts
const INLINE = /^(?:begin|end|multicolumn|multirow|makecell|parbox|rule|textcolor|colorbox|fcolorbox|href|SI|SIrange|qty|qtyrange|texorpdfstring|frac|dfrac|tfrac|binom|setcounter|addtocounter|setlength|raisebox|resizebox|scalebox|adjustbox|fontsize|specialrule|hyperref|foreignlanguage|newcommand|renewcommand)$/
const GRAPHIC = /\\begin\{(?!itemize|enumerate|description|quote|quotation|abstract|center)|\\\[|\$\$|\\(?:includegraphics|input|include)\b|(?:^|[^\\])&|\\(?:top|mid|bottom|h)(?:rule|line)\b/
const LIST = /\\begin\{(?:itemize|enumerate|description)\}|\\item\b[\s\S]*\\item\b/
const INNER = /(?<!\\)\$(?:\\.|[^$\\])*\$|\\\((?:[^\\]|\\[^)])*\\\)|\\(?:verb\*?|lstinline(?:\[[^\]]*\])?|mintinline(?:\[[^\]]*\])?\{[^{}]*\})([^\w\s*{[])[^\n]*?\1|\\(?:url|path|nolinkurl|href|lstinline|texttt|code|email|ensuremath|bibitem|[gG]ls[a-zA-Z]*|[aA]c(?:[slf]?p?|r(?:short|long|full)(?:pl)?)|mintinline\s*\{[^{}]*\}|[a-zA-Z]*(?:[cC]ite|ref|label|graphics|input|include|file)[a-zA-Z]*)\*?\s*(?:\[[^\]]*\]\s*)*\{[^{}]*\}/g
const SCRIPT = /(?<!\\)[_^](?=[{\\a-zA-Z0-9*])/
```

## Cases it had to get right

| Source | What it should show |
| --- | --- |
| `\textquotedblleft`, new line, `forget\textquotedblright\ about` | “forget” about, with no gap after the opening quote |
| A line break in the source | A space. Nothing between two Chinese characters. Only an empty line starts a paragraph |
| `% old sentence` on a line of its own | Nothing, and the paragraph goes on. A `%` inside `\url` isn't a comment |
| `In \LaTeX\`, new line, `we write` | In LaTeX we write |
| `x \ie{}the y` with `\newcommand{\ie}{i.e.\ }` | x i.e. the y |
| `1.1\,\textmu s` | 1.1µs |
| `\isotope[3][]{He}` | ³He |
| `\cmark` defined as `\ding{51}` | ✓ |
| `\title[Short]{Long}` | Long. The interval `[0, 1] {stays}` in a sentence isn't a short title |
| `\citep[pp.~3--5]{smith}` | The citation as the PDF prints it, (Smith 2020, pp. 3–5) |
| `Vectors in \R$^n$` with `\R` defined by `\ensuremath` | One formula next to another, without `$$` in between |
| `$X \indep Y$` with `\indep` defined as `\mbox{$\perp$}` | X⊥Y |
| `\let\temp\phi \let\phi\varphi \let\varphi\temp` | The two are swapped once, not back again |
| `\let\oldexp\exp \renewcommand{\exp}[1]{\oldexp\left(#1\right)}` | exp(x), without going round in circles |
| `\renewcommand{\left}{\mathopen{}\mathclose\bgroup\originalleft}` | An ordinary bracket |
| `\newcommand{\text}[1]{\ClassError…}` in a journal template | Ignored, because it only reports an error |
| `\be … \ee` around a formula | A formula, although the environment has a private name |
| `\gls{auc_roc}`, `\ac{gpt_4}`, `\url{…?x=1&y=2}` | Text. The `_` and `&` don't make it a formula or a table |
| A command that prints an icon with `\includegraphics` | Left as it is, so the rest of the sentence stays readable |
| `\setlength{\parskip}{3pt plus 1pt}` | Nothing. Its numbers aren't text |

Most of these are tested in `test/formula.test.ts`.

## What it still got wrong

The same 836 edits were made in 18 papers with the old view and with the new one, and every sentence was compared with the new PDF letter by letter. The old view got 39 sentences wrong, in 17 of the papers. The new one got 2 wrong, where the paragraph couldn't be matched and the old way was used instead.

| In the PDF | What the old view showed | Why |
| --- | --- | --- |
| Fig. 12), Appendix H, Proposition 4 | Fig), Appendix, Proposition | Numbers of references were read off the page, from between the words before and after. That failed for some |
| Fig. 2e | Fig. 2ee | In `\ref{fig}e` the letter was read as part of the number, then printed again |
| [61, 85], [1] | van2010distributed, nnunet21 | When the number couldn't be found on the page, the key was shown instead |
| Abadie (2005) | Abadie | `\citet` whose text couldn't be found on the page. The key had no year in it |
| A superscript 3 for a new footnote | The whole footnote inside the sentence | Footnotes were typeset where they stand in the source |
| 50,000 | 50000 | `\num` was only passed through |
| 12 min | 12 | `\qty` lost a unit written as a command |
| A double-struck 1 | A plain 1 | KaTeX has no `\mathbbm` digits |
| A color, capitals, a larger size | A dotted line under the old words | `\textcolor`, `\MakeUppercase` and `\large` weren't followed |

Lines also broke in other places than in the new PDF, so an edit often ended in a gap. More rows in the tables would fix some of this, but every package brings new commands.

## The rest of the old code

| Where, at `c875198` | What it does |
| --- | --- |
| `src/renderer/marks.ts`: `patched`, `restyle`, `learn`, `borrow`, `typeset` | Decides what is typeset in place, notices bold and italic, and reads the numbers of citations off the PDF |
| `src/renderer/components/TexText.tsx`: `render` | Turns TeX into words with the tables above |
| `src/renderer/spelling.ts`, `src/renderer/formula.ts`, `src/shared/macros.ts` | The tables and the expansion of definitions, in full |

`git show c875198:src/renderer/marks.ts` prints a file as it was.
