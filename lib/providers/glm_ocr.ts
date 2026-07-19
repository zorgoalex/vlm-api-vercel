import { rowsFromRawMarkdown, rowsToCsv } from "./mistral_ocr.ts";

export interface OcrCompatiblePayload {
  model: string;
  messages: Array<{
    role: string;
    content: Array<{
      type: string;
      image_url?: { url: string };
    }>;
  }>;
}

type GlmOcrResponse = {
  id?: string;
  created?: number;
  model?: string;
  md_results?: string;
  usage?: Record<string, unknown>;
  request_id?: string;
};

export function extractOcrFile(payload: OcrCompatiblePayload): string {
  for (const message of payload.messages) {
    for (const item of message.content) {
      const url = item.image_url?.url;
      if (!url) continue;
      return url;
    }
  }
  throw new Error("GLM-OCR requires one image URL or base64 image");
}

export function toOpenAiOcrResponse(raw: GlmOcrResponse) {
  const rawContent = raw.md_results ?? "";
  return {
    id: raw.id ?? raw.request_id ?? crypto.randomUUID(),
    created: raw.created ?? Math.floor(Date.now() / 1000),
    object: "chat.completion",
    model: "glm-ocr",
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: rowsToCsv(rowsFromRawMarkdown(rawContent)),
      },
      finish_reason: "stop",
    }],
    usage: raw.usage,
    raw_content: rawContent,
  };
}

export function toOcrSseResponse(raw: GlmOcrResponse): Response {
  const normalized = toOpenAiOcrResponse(raw);
  const contentChunk = {
    id: normalized.id,
    created: normalized.created,
    object: "chat.completion.chunk",
    model: normalized.model,
    choices: [{
      index: 0,
      delta: {
        role: "assistant",
        content: normalized.choices[0].message.content,
      },
      finish_reason: null,
    }],
  };
  const finishChunk = {
    id: normalized.id,
    created: normalized.created,
    object: "chat.completion.chunk",
    model: normalized.model,
    choices: [{
      index: 0,
      delta: { role: "assistant", content: "" },
      finish_reason: "stop",
    }],
    usage: normalized.usage,
    raw_content: normalized.raw_content,
  };
  const body = `data: ${JSON.stringify(contentChunk)}\n\n` +
    `data: ${JSON.stringify(finishChunk)}\n\n` +
    "data: [DONE]\n\n";
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}

export async function callGlmOcr(
  payload: OcrCompatiblePayload,
  stream: boolean,
  config: { apiKey: string; url: string; providerName: string },
): Promise<Response> {
  const response = await fetch(config.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: "glm-ocr",
      file: extractOcrFile(payload),
      return_crop_images: false,
      need_layout_visualization: false,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error");
    throw new Error(
      `${config.providerName} GLM-OCR API error (${response.status}): ${errorText}`,
    );
  }

  const raw = await response.json() as GlmOcrResponse;
  if (stream) return toOcrSseResponse(raw);
  return Response.json(toOpenAiOcrResponse(raw));
}
