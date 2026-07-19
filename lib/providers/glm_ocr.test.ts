import { assertEquals, assertRejects } from "jsr:@std/assert";
import { extractOcrFile, toOcrSseResponse, toOpenAiOcrResponse } from "./glm_ocr.ts";

function payload(imageUrl?: string) {
  return {
    model: "glm-ocr",
    messages: [{
      role: "user",
      content: imageUrl
        ? [{ type: "image_url", image_url: { url: imageUrl } }]
        : [{ type: "text" }],
    }],
  };
}

Deno.test("extractOcrFile keeps a regular URL", () => {
  assertEquals(
    extractOcrFile(payload("https://example.com/page.jpg")),
    "https://example.com/page.jpg",
  );
});

Deno.test("extractOcrFile keeps a data URL prefix so the OCR API can detect format", () => {
  assertEquals(
    extractOcrFile(payload("data:image/png;base64,YWJj")),
    "data:image/png;base64,YWJj",
  );
});

Deno.test("extractOcrFile rejects a payload without an image", async () => {
  await assertRejects(
    async () => extractOcrFile(payload()),
    Error,
    "requires one image",
  );
});

Deno.test("GLM-OCR response is normalized to chat completions", () => {
  const response = toOpenAiOcrResponse({
    id: "task-1",
    created: 123,
    md_results: "397 x 597 = 3",
    usage: { total_tokens: 42 },
  });
  assertEquals(response.choices[0].message.content, "397;597;3");
  assertEquals(response.raw_content, "397 x 597 = 3");
  assertEquals(response.usage, { total_tokens: 42 });
});

Deno.test("GLM-OCR SSE response contains content, usage, and DONE", async () => {
  const response = toOcrSseResponse({
    id: "task-1",
    md_results: "397 x 597 = 3",
    usage: { total_tokens: 42 },
  });
  const text = await response.text();
  assertEquals(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
  assertEquals(text.includes("397;597;3"), true);
  assertEquals(text.includes('"total_tokens":42'), true);
  assertEquals(text.endsWith("data: [DONE]\n\n"), true);
});
