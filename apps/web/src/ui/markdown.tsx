import 'katex/dist/katex.min.css';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import { parser } from '@lezer/python';
import { type ReactNode, useMemo } from 'react';
import { Link } from 'react-router';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

export function Code({ code, label = 'Code', plain }: { code: string; label?: string; plain?: boolean }) {
  const parts = useMemo(() => {
    if (plain) return code;
    const out: ReactNode[] = [];
    highlightCode(code, parser.parse(code), classHighlighter, (text, classes) => { out.push(classes ? <span key={out.length} className={classes}>{text}</span> : text); }, () => { out.push('\n'); });
    return out;
  }, [code, plain]);
  // Focusable so that long lines can be scrolled from the keyboard.
  // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
  return <pre className="code" tabIndex={0} role={label === 'Code' ? 'group' : 'region'} aria-label={label}><code>{parts}</code></pre>;
}

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const text = String(children);
    const language = /language-(\w+)/.exec(className ?? '')?.[1];
    return language || text.includes('\n') ? <Code code={text.replace(/\n$/, '')} plain={language !== 'python' && language !== 'py'} /> : <code>{children}</code>;
  },
  a: ({ href, children }) => /^\/(?!\/)/.test(href ?? '') ? <Link className="link" to={href!}>{children}</Link> : <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
  // The empty corner of a table is not a header.
  th: ({ children }) => (children ? <th>{children}</th> : <td>{children}</td>),
  img: ({ alt }) => <span className="muted">[Image not loaded: {alt || 'no description'}]</span>,
};
/** Raw HTML stays off, so model and candidate text cannot inject markup. Remote images are not loaded. */
export function Markdown({ children }: { children: string }) {
  return <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>{children}</ReactMarkdown></div>;
}
