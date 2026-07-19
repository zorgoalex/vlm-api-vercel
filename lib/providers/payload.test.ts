import { buildVisionPayload } from "./payload.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function withEnv(name: string, value: string | undefined, fn: () => void) {
  const prev = Deno.env.get(name);
  try {
    if (value === undefined) Deno.env.delete(name);
    else Deno.env.set(name, value);
    fn();
  } finally {
    if (prev === undefined) Deno.env.delete(name);
    else Deno.env.set(name, prev);
  }
}

Deno.test("buildVisionPayload: default provider is zai and default model is glm-4.6v-flash", () => {
  withEnv("DEFAULT_MODEL", undefined, () => {
    const { payload, provider } = buildVisionPayload({});
    assert(provider === "zai", `expected provider=zai, got ${String(provider)}`);
    assert(payload.model === "glm-4.6v-flash", `expected glm-4.6v-flash, got ${payload.model}`);
  });
});

Deno.test("buildVisionPayload: bigmodel default model is glm-4.5v when DEFAULT_MODEL is not set", () => {
  withEnv("DEFAULT_MODEL", undefined, () => {
    const { payload, provider } = buildVisionPayload({ provider: "bigmodel" });
    assert(provider === "bigmodel", `expected provider=bigmodel, got ${String(provider)}`);
    assert(payload.model === "glm-4.5v", `expected glm-4.5v, got ${payload.model}`);
  });
});

Deno.test("buildVisionPayload: DEFAULT_MODEL overrides provider defaults", () => {
  withEnv("DEFAULT_MODEL", "custom-model", () => {
    const { payload, provider } = buildVisionPayload({ provider: "zai" });
    assert(provider === "zai", `expected provider=zai, got ${String(provider)}`);
    assert(payload.model === "custom-model", `expected custom-model, got ${payload.model}`);
  });
});

Deno.test("buildVisionPayload: OpenRouter uses the benchmark leader by default", () => {
  withEnv("OPENROUTER_DEFAULT_MODEL", undefined, () => {
    const { payload, provider } = buildVisionPayload({
      provider: "openrouter",
    });
    assert(
      provider === "openrouter",
      `expected provider=openrouter, got ${String(provider)}`,
    );
    assert(
      payload.model === "google/gemini-3-flash-preview",
      `expected google/gemini-3-flash-preview, got ${payload.model}`,
    );
  });
});

Deno.test("buildVisionPayload: provider-specific model overrides OpenRouter default", () => {
  withEnv("OPENROUTER_DEFAULT_MODEL", "custom/openrouter-model", () => {
    const { payload } = buildVisionPayload({ provider: "openrouter" });
    assert(
      payload.model === "custom/openrouter-model",
      `expected custom/openrouter-model, got ${payload.model}`,
    );
  });
});

Deno.test("buildVisionPayload: thinking supported for zai", () => {
  const { payload } = buildVisionPayload({ provider: "zai", thinking: "enabled" });
  assert(payload.thinking?.type === "enabled", "expected thinking.type=enabled");
});

Deno.test("buildVisionPayload: reasoning is disabled by default", () => {
  const zai = buildVisionPayload({ provider: "zai" }).payload;
  assert(zai.thinking?.type === "disabled", "expected ZAI thinking disabled");

  const openrouter = buildVisionPayload({ provider: "openrouter" }).payload;
  assert(
    openrouter.reasoning?.effort === "none",
    "expected OpenRouter reasoning.effort=none",
  );
});

Deno.test("buildVisionPayload: existing data URL is not wrapped twice", () => {
  const { payload } = buildVisionPayload({
    image_base64: "data:image/jpeg;base64,YWJj",
  });
  assert(
    payload.messages[0].content[0].image_url.url ===
      "data:image/jpeg;base64,YWJj",
    "expected unchanged data URL",
  );
});

Deno.test("buildVisionPayload: raw base64 uses the declared MIME type", () => {
  const { payload } = buildVisionPayload({
    image_base64: "YWJj",
    image_mime_type: "image/jpeg",
  });
  assert(
    payload.messages[0].content[0].image_url.url ===
      "data:image/jpeg;base64,YWJj",
    "expected JPEG data URL",
  );
});

Deno.test("buildVisionPayload: for zai, image content goes before text (docs example order)", () => {
  const { payload } = buildVisionPayload({
    provider: "zai",
    prompt: "Опиши изображение",
    image_url: "https://example.com/image.jpg",
  });

  const items = payload.messages?.[0]?.content;
  assert(Array.isArray(items), "expected messages[0].content to be an array");
  assert(items.length >= 2, "expected at least 2 content items");
  assert(items[0].type === "image_url", "expected first item to be image_url");
  assert(items[1].type === "text", "expected second item to be text");
});
