import { assertEquals } from "jsr:@std/assert";
import {
  buildMistralOcrPayload,
  type MistralOcrMetrics,
  normalizeMistralOcrResponse,
  rowsFromRawMarkdown,
  rowsToCsv,
} from "./mistral_ocr.ts";

const EMPTY_METRICS: MistralOcrMetrics = {
  total_ms: 0,
  provider_ms: 0,
  ttfb_ms: 0,
  parse_ms: 0,
  retries: 0,
  rate_limit_count: 0,
  attempts: [],
};

Deno.test("Mistral OCR raw payload keeps an existing data URL and does not apply a prompt", () => {
  const payload = buildMistralOcrPayload({
    image_base64: "data:image/jpeg;base64,YWJj",
    prompt: "must not be sent in raw mode",
  });
  assertEquals(payload.model, "mistral-ocr-2512");
  assertEquals(payload.document, {
    type: "image_url",
    image_url: "data:image/jpeg;base64,YWJj",
  });
  assertEquals("document_annotation_prompt" in payload, false);
});

Deno.test("Mistral OCR annotation payload includes prompt and strict schema", () => {
  const payload = buildMistralOcrPayload({
    mode: "annotation",
    image_base64: "YWJj",
    prompt: "Extract rows",
  });
  assertEquals(payload.document, {
    type: "image_url",
    image_url: "data:image/jpeg;base64,YWJj",
  });
  assertEquals(payload.document_annotation_prompt, "Extract rows");
  assertEquals(typeof payload.document_annotation_format, "object");
});

Deno.test("raw Mistral markdown is normalized to furniture CSV", () => {
  const rows = rowsFromRawMarkdown(
    "Фасад. HOF White.\nЦена 14600 р.\n1. 1116 * 597-1.\n- 720 × 450 = 2",
  );
  assertEquals(rowsToCsv(rows), "1116;597;1\n720;450;2");
});

Deno.test("raw normalization supports Mistral tables, hyphens, and trailing units", () => {
  const rows = rowsFromRawMarkdown(
    "| 2240 | × | 550 = 1 |\n2) 578-497 = 2 шт\n500 x 448 = 4 uit",
  );
  assertEquals(rowsToCsv(rows), "2240;550;1\n578;497;2\n500;448;4");
});

Deno.test("raw normalization supports OCR 4 LaTeX and domain glyph for handwritten 7", () => {
  const rows = rowsFromRawMarkdown(
    String.raw`$$\begin{array}{r} 1685 \times 213 = 2 \\ 564 \times 213 = 1 \\ \hline \end{array}$$
39♀ x 59₵ = 3`,
  );
  assertEquals(rowsToCsv(rows), "1685;213;2\n564;213;1\n397;597;3");
});

Deno.test("raw normalization handles a corrected chain and rejects impossible quantity", () => {
  const rows = rowsFromRawMarkdown(
    "668 x 100 = 700 x 100 = 2 шт\n668 x 100 = 700 шт",
  );
  assertEquals(rowsToCsv(rows), "668;100;2");
});

Deno.test("raw normalization joins OCR-separated handwritten ones", () => {
  const rows = rowsFromRawMarkdown("10. I I I 6 * 597 - 1.");
  assertEquals(rowsToCsv(rows), "1116;597;1");
});

Deno.test("raw normalization extracts HTML tables and spaced math digits", () => {
  const rows = rowsFromRawMarkdown(
    `<table><tr><td>1685</td><td>×</td><td>213</td><td>=</td><td>2</td></tr>` +
      `<tr><td>500x448</td><td>4unit</td></tr></table>\n` +
      String.raw`1. $ 3 9 6 \times 5 2 7 - 1 0 $`,
  );
  assertEquals(rowsToCsv(rows), "1685;213;2\n500;448;4\n396;527;10");
});

Deno.test("annotation rows are normalized to furniture CSV", () => {
  const result = normalizeMistralOcrResponse(
    {
      model: "mistral-ocr-2512",
      pages: [{ index: 0, markdown: "raw" }],
      document_annotation: JSON.stringify({
        rows: [{ height: 1116, width: 597, quantity: 1 }],
      }),
      usage_info: { pages_processed: 1 },
    },
    "annotation",
    EMPTY_METRICS,
  );
  assertEquals(result.content, "1116;597;1");
  assertEquals(result.prompt_applied, true);
  assertEquals(result.usage_info, { pages_processed: 1 });
});
