"use client";

import type React from "react";
import Link from "next/link";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/workspace/components/ui/tabs";
import { Textarea } from "@/workspace/components/ui/textarea";
import { cn } from "@/workspace/lib/utils";

// ── Link safety helpers ──────────────────────────────────────────────────────

function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return trimmed;
  try {
    const url = new URL(trimmed);
    if (
      url.protocol === "http:" ||
      url.protocol === "https:" ||
      url.protocol === "mailto:"
    ) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

function isExternal(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

// Trim trailing punctuation that commonly follows an autolinked URL.
function trimTrailingPunctuation(url: string): { url: string; trailing: string } {
  let end = url.length;
  while (end > 0 && /[.,;:!?]/.test(url[end - 1])) end -= 1;
  // Drop an unmatched closing paren.
  if (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
    end -= 1;
  }
  return { url: url.slice(0, end), trailing: url.slice(end) };
}

function MarkdownLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  const safe = safeHref(href);
  if (!safe) return <span>{children}</span>;
  const classes =
    "text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:no-underline break-words";
  if (isExternal(safe)) {
    return (
      <a
        href={safe}
        target="_blank"
        rel="noopener noreferrer"
        className={classes}
      >
        {children}
      </a>
    );
  }
  return (
    <Link href={safe} className={classes}>
      {children}
    </Link>
  );
}

// ── Inline markdown ──────────────────────────────────────────────────────────

const INLINE_RE =
  /(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*]+\*)|(_[^_]+_)|(`[^`]+`)|(\[[^\]]*\]\([^)\s]+\))|(https?:\/\/[^\s<>()]+)/g;

export function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  // A fresh instance per call keeps recursive calls from clobbering the
  // shared regex's lastIndex.
  const re = new RegExp(INLINE_RE.source, "g");

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];

    if (match[1] || match[2]) {
      const inner = token.slice(2, -2);
      nodes.push(<strong key={`b-${key++}`}>{renderInline(inner)}</strong>);
    } else if (match[3] || match[4]) {
      const inner = token.slice(1, -1);
      nodes.push(<em key={`i-${key++}`}>{renderInline(inner)}</em>);
    } else if (match[5]) {
      nodes.push(
        <code
          key={`c-${key++}`}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (match[6]) {
      const linkMatch = /^\[([^\]]*)\]\(([^)\s]+)\)$/.exec(token);
      if (linkMatch) {
        nodes.push(
          <MarkdownLink key={`l-${key++}`} href={linkMatch[2]}>
            {renderInline(linkMatch[1])}
          </MarkdownLink>,
        );
      } else {
        nodes.push(token);
      }
    } else if (match[7]) {
      const { url, trailing } = trimTrailingPunctuation(token);
      nodes.push(
        <MarkdownLink key={`a-${key++}`} href={url}>
          {url}
        </MarkdownLink>,
      );
      if (trailing) nodes.push(trailing);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

// ── Block markdown ───────────────────────────────────────────────────────────

const HEADING_CLASS: Record<number, string> = {
  1: "text-2xl font-bold mt-4 mb-2",
  2: "text-xl font-semibold mt-4 mb-2",
  3: "text-lg font-semibold mt-3 mb-2",
  4: "text-base font-semibold mt-3 mb-1.5",
  5: "text-sm font-semibold mt-2 mb-1",
  6: "text-sm font-semibold mt-2 mb-1 text-muted-foreground",
};

function isBlockStart(line: string): boolean {
  return (
    /^\s*```/.test(line) ||
    /^(#{1,6})\s+/.test(line) ||
    /^\s*([-*_])\1{2,}\s*$/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*([-+*])\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line)
  );
}

export function renderMarkdownBlocks(content: string): React.ReactNode[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (/^\s*```/.test(line)) {
      i += 1;
      const code: string[] = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push(
        <pre
          key={`code-${key++}`}
          className="my-3 overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed"
        >
          <code className="font-mono">{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${level}` as keyof React.JSX.IntrinsicElements;
      blocks.push(
        <Tag key={`h-${key++}`} className={HEADING_CLASS[level]}>
          {renderInline(heading[2].trim())}
        </Tag>,
      );
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(<hr key={`hr-${key++}`} className="my-4 border-border" />);
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`q-${key++}`}
          className="my-3 border-l-2 border-primary/40 pl-3 text-muted-foreground italic"
        >
          {renderMarkdownBlocks(quote.join("\n"))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-+*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-+*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-+*]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${key++}`} className="my-2 list-disc space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${key++}`} className="my-2 list-decimal space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Blank line
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Paragraph: gather until blank line or a new block starts
    const para: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i])) {
      para.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${key++}`} className="my-2 whitespace-pre-wrap break-words">
        {renderInline(para.join("\n"))}
      </p>,
    );
  }

  return blocks;
}

// ── Renderer ─────────────────────────────────────────────────────────────────

export function MarkdownRenderer({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "text-sm text-muted-foreground leading-relaxed",
        className,
      )}
    >
      {content?.trim() ? (
        renderMarkdownBlocks(content)
      ) : (
        <span className="text-muted-foreground/70">No details provided.</span>
      )}
    </div>
  );
}

// ── Display with Markdown / Raw tabs ─────────────────────────────────────────

export function MarkdownContent({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <Tabs defaultValue="rendered" className={cn("w-full", className)}>
      <TabsList className="mb-2 h-7">
        <TabsTrigger value="rendered" className="px-2 py-1 text-xs">
          Markdown
        </TabsTrigger>
        <TabsTrigger value="raw" className="px-2 py-1 text-xs">
          Raw
        </TabsTrigger>
      </TabsList>
      <TabsContent value="rendered">
        <MarkdownRenderer content={content} />
      </TabsContent>
      <TabsContent value="raw">
        <pre className="max-h-[45vh] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2.5 font-mono text-xs leading-relaxed text-foreground">
          {content || "No details provided."}
        </pre>
      </TabsContent>
    </Tabs>
  );
}

// ── Editor with Markdown / Raw tabs ─────────────────────────────────────────

export function MarkdownEditor({
  id,
  value,
  onChange,
  placeholder,
  rows = 4,
  className,
  textareaClassName,
  ariaInvalid,
  ariaDescribedBy,
  required,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  className?: string;
  textareaClassName?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <Tabs defaultValue="raw" className={cn("w-full", className)}>
      <TabsList className="mb-2 h-7">
        <TabsTrigger value="md" className="px-2 py-1 text-xs">
          Markdown
        </TabsTrigger>
        <TabsTrigger value="raw" className="px-2 py-1 text-xs">
          Raw
        </TabsTrigger>
      </TabsList>
      <TabsContent value="md">
        <div className="min-h-[120px] rounded-md border bg-muted/30 p-3">
          {value?.trim() ? (
            <MarkdownRenderer content={value} />
          ) : (
            <p className="text-xs text-muted-foreground">
              Nothing to preview yet. Use Markdown in the Raw tab.
            </p>
          )}
        </div>
      </TabsContent>
      <TabsContent value="raw">
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={rows}
          className={cn("min-h-[120px] w-full min-w-0", textareaClassName)}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          required={required}
          disabled={disabled}
        />
      </TabsContent>
    </Tabs>
  );
}
