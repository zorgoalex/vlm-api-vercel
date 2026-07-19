export type MistralOcrMode = "raw" | "annotation";

export interface MistralOcrInput {
  model?: string;
  mode?: MistralOcrMode;
  prompt?: string;
  image_url?: string;
  image_base64?: string;
  image_mime_type?: string;
  include_image_base64?: boolean;
  table_format?: "markdown" | "html";
  document_annotation_format?: Record<string, unknown>;
  max_retries?: number;
  timeout_ms?: number;
}

type MistralOcrPage = {
  index?: number;
  markdown?: string;
  images?: unknown[];
  dimensions?: Record<string, unknown>;
};

type MistralOcrRawResponse = {
  pages?: MistralOcrPage[];
  model?: string;
  document_annotation?: string | Record<string, unknown>;
  usage_info?: Record<string, unknown>;
};

export type OcrRow = {
  height: number;
  width: number;
  quantity: number;
};

export type OcrAttemptMetrics = {
  attempt: number;
  status: number;
  ttfb_ms: number;
  provider_ms: number;
};

export type MistralOcrMetrics = {
  total_ms: number;
  provider_ms: number;
  ttfb_ms: number;
  parse_ms: number;
  retries: number;
  rate_limit_count: number;
  attempts: OcrAttemptMetrics[];
};

export type MistralOcrResult = {
  provider: "mistral";
  model: string;
  mode: MistralOcrMode;
  prompt_applied: boolean;
  content: string;
  raw_content: string;
  rows: OcrRow[];
  pages: MistralOcrPage[];
  document_annotation?: string | Record<string, unknown>;
  usage_info?: Record<string, unknown>;
  metrics: MistralOcrMetrics;
};

export class MistralOcrError extends Error {
  constructor(
    message: string,
    public readonly upstreamStatus: number,
    public readonly metrics: MistralOcrMetrics,
    public readonly upstreamBody?: unknown,
  ) {
    super(message);
    this.name = "MistralOcrError";
  }
}

const DEFAULT_ANNOTATION_PROMPT = `Extract only furniture part rows from the image.
Each relevant row contains height, width, and quantity.
Ignore prices, labels, dates, notes, row numbers, and all other text.
Copy every digit exactly as written. Do not calculate, infer, or autocorrect values.`;

export const FURNITURE_ROWS_SCHEMA: Record<string, unknown> = {
  type: "json_schema",
  json_schema: {
    name: "furniture_part_rows",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        rows: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              height: { type: "integer", minimum: 1 },
              width: { type: "integer", minimum: 1 },
              quantity: { type: "integer", minimum: 1 },
            },
            required: ["height", "width", "quantity"],
          },
        },
      },
      required: ["rows"],
    },
  },
};

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeImage(input: MistralOcrInput): string {
  if (input.image_url?.trim()) return input.image_url.trim();
  if (!input.image_base64?.trim()) {
    throw new Error("Mistral OCR requires image_url or image_base64");
  }
  const value = input.image_base64.trim();
  if (value.startsWith("data:")) return value;
  const mime = input.image_mime_type?.trim() || "image/jpeg";
  return `data:${mime};base64,${value}`;
}

export function buildMistralOcrPayload(input: MistralOcrInput): Record<string, unknown> {
  const mode = input.mode ?? "raw";
  if (mode !== "raw" && mode !== "annotation") {
    throw new Error(`Unsupported Mistral OCR mode '${String(mode)}'`);
  }

  const payload: Record<string, unknown> = {
    model: input.model?.trim() || Deno.env.get("MISTRAL_OCR_MODEL") ||
      "mistral-ocr-2512",
    document: {
      type: "image_url",
      image_url: normalizeImage(input),
    },
    include_image_base64: input.include_image_base64 === true,
  };
  if (input.table_format) payload.table_format = input.table_format;

  if (mode === "annotation") {
    payload.document_annotation_prompt = input.prompt?.trim() ||
      DEFAULT_ANNOTATION_PROMPT;
    payload.document_annotation_format = input.document_annotation_format ??
      FURNITURE_ROWS_SCHEMA;
  }
  return payload;
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function rowsFromAnnotation(annotation: unknown): OcrRow[] {
  let parsed = annotation;
  if (typeof annotation === "string") {
    try {
      parsed = JSON.parse(annotation);
    } catch {
      return [];
    }
  }
  if (!parsed || typeof parsed !== "object") return [];
  const candidateRows = (parsed as { rows?: unknown }).rows;
  if (!Array.isArray(candidateRows)) return [];

  const rows: OcrRow[] = [];
  for (const candidate of candidateRows) {
    if (!candidate || typeof candidate !== "object") continue;
    const record = candidate as Record<string, unknown>;
    const height = positiveInteger(record.height);
    const width = positiveInteger(record.width);
    const quantity = positiveInteger(record.quantity);
    if (height && width && quantity) rows.push({ height, width, quantity });
  }
  return rows;
}

export function rowsFromRawMarkdown(markdown: string): OcrRow[] {
  const rows: OcrRow[] = [];
  const normalizedMarkdown = markdown
    .replace(/\\times/gi, "x")
    .replace(/[₵♀]/g, "7")
    .replace(/\\begin\{array\}\{[^}]*\}|\\end\{array\}|\\hline/g, "")
    .replace(/\\\\/g, "\n")
    .replace(/\$\$/g, "")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/td>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  for (const rawLine of normalizedMarkdown.split(/\r?\n/)) {
    const line = rawLine
      .replace(/\|/g, " ")
      .replace(/^\s*[-*]\s+/, "")
      .replace(
        /\b(?:[Il]\s+){2,}(?:[Il]|\d)/g,
        (value) => value.replace(/[Il]/g, "1").replace(/\s+/g, ""),
      )
      .replace(
        /\b\d(?:\s+\d){1,}\b/g,
        (value) => value.replace(/\s+/g, ""),
      )
      .trim();
    const corrected = line.match(
      /(\d{2,5})\s*(?:[xх×*;-])\s*(\d{2,5})\s*=\s*\d{2,5}\s*(?:[xх×*;-])\s*\d{2,5}\s*=\s*(\d{1,3})(?!\d)/i,
    );
    const match = line.match(
      /(\d{2,5})\s*(?:[xх×*;-])\s*(\d{2,5})\s*(?:[-=xх×*;])\s*(\d{1,3})(?!\d)/i,
    );
    const compactUnitMatch = line.match(
      /(\d{2,5})\s*(?:[xх×*])\s*(\d{2,5})\s+(\d{1,3})\s*(?:unit|шт|мт)\b/i,
    );
    const selected = corrected ?? match ?? compactUnitMatch;
    if (!selected) continue;
    const height = Number(selected[1]);
    const width = Number(selected[2]);
    const quantity = Number(selected[3]);
    if (height < 5 || height > 3_000) continue;
    if (width < 5 || width > 3_000) continue;
    if (quantity < 1 || quantity > 200) continue;
    rows.push({ height, width, quantity });
  }
  return rows;
}

export function rowsToCsv(rows: OcrRow[]): string {
  return rows.map((row) => `${row.height};${row.width};${row.quantity}`).join("\n");
}

export function normalizeMistralOcrResponse(
  raw: MistralOcrRawResponse,
  mode: MistralOcrMode,
  metrics: MistralOcrMetrics,
): MistralOcrResult {
  const pages = Array.isArray(raw.pages) ? raw.pages : [];
  const rawContent = pages
    .map((page) => typeof page.markdown === "string" ? page.markdown.trim() : "")
    .filter(Boolean)
    .join("\n");
  const annotationRows = mode === "annotation" ? rowsFromAnnotation(raw.document_annotation) : [];
  const rows = annotationRows.length > 0 ? annotationRows : rowsFromRawMarkdown(rawContent);

  return {
    provider: "mistral",
    model: raw.model || "mistral-ocr-2512",
    mode,
    prompt_applied: mode === "annotation",
    content: rowsToCsv(rows),
    raw_content: rawContent,
    rows,
    pages,
    document_annotation: raw.document_annotation,
    usage_info: raw.usage_info,
    metrics,
  };
}

function retryDelayMs(response: Response, retryIndex: number): number {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 5_000);
  }
  return [250, 750, 1_500][retryIndex] ?? 1_500;
}

export async function callMistralOcr(
  input: MistralOcrInput,
  dependencies: {
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<MistralOcrResult> {
  const apiKey = Deno.env.get("MISTRAL_API_KEY");
  if (!apiKey) throw new Error("MISTRAL_API_KEY not configured");

  const fetchImpl = dependencies.fetch ?? fetch;
  const sleep = dependencies.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const mode = input.mode ?? "raw";
  const payload = buildMistralOcrPayload(input);
  const maxRetries = Math.max(0, Math.min(3, input.max_retries ?? 2));
  const timeoutMs = Math.max(
    1_000,
    Math.min(
      30_000,
      input.timeout_ms ??
        (Number(Deno.env.get("MISTRAL_OCR_TIMEOUT_MS")) || 10_000),
    ),
  );
  const startedAt = performance.now();
  const attempts: OcrAttemptMetrics[] = [];
  let providerMs = 0;
  let rateLimitCount = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptStartedAt = performance.now();
    let response: Response;
    try {
      response = await fetchImpl("https://api.mistral.ai/v1/ocr", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const elapsed = performance.now() - attemptStartedAt;
      attempts.push({
        attempt: attempt + 1,
        status: 0,
        ttfb_ms: roundMs(elapsed),
        provider_ms: roundMs(elapsed),
      });
      providerMs += elapsed;
      const metrics: MistralOcrMetrics = {
        total_ms: roundMs(performance.now() - startedAt),
        provider_ms: roundMs(providerMs),
        ttfb_ms: roundMs(elapsed),
        parse_ms: 0,
        retries: attempts.length - 1,
        rate_limit_count: rateLimitCount,
        attempts,
      };
      throw new MistralOcrError(
        error instanceof DOMException && error.name === "TimeoutError"
          ? `Mistral OCR timed out after ${timeoutMs}ms`
          : `Mistral OCR network error: ${error instanceof Error ? error.message : String(error)}`,
        504,
        metrics,
      );
    }
    const headersAt = performance.now();
    const responseText = await response.text();
    const bodyAt = performance.now();
    const attemptProviderMs = bodyAt - attemptStartedAt;
    providerMs += attemptProviderMs;
    attempts.push({
      attempt: attempt + 1,
      status: response.status,
      ttfb_ms: roundMs(headersAt - attemptStartedAt),
      provider_ms: roundMs(attemptProviderMs),
    });
    if (response.status === 429) rateLimitCount++;

    const retryable = response.status === 429 || response.status >= 500;
    if (!response.ok && retryable && attempt < maxRetries) {
      await sleep(retryDelayMs(response, attempt));
      continue;
    }

    const parseStartedAt = performance.now();
    let parsed: unknown;
    try {
      parsed = responseText ? JSON.parse(responseText) : {};
    } catch {
      parsed = { raw: responseText };
    }
    const parseMs = performance.now() - parseStartedAt;
    const metrics: MistralOcrMetrics = {
      total_ms: roundMs(performance.now() - startedAt),
      provider_ms: roundMs(providerMs),
      ttfb_ms: attempts.at(-1)?.ttfb_ms ?? 0,
      parse_ms: roundMs(parseMs),
      retries: attempts.length - 1,
      rate_limit_count: rateLimitCount,
      attempts,
    };

    if (!response.ok) {
      throw new MistralOcrError(
        `Mistral OCR API error (${response.status})`,
        response.status,
        metrics,
        parsed,
      );
    }
    return normalizeMistralOcrResponse(
      parsed as MistralOcrRawResponse,
      mode,
      metrics,
    );
  }

  throw new Error("Mistral OCR request ended without a response");
}
