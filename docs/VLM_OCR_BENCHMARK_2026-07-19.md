# Handwritten furniture OCR benchmark — 2026-07-19

## Decision

The current production leader is:

- provider: OpenRouter;
- model: `google/gemini-3-flash-preview`;
- prompt: `promt_task/prompt_for_task/p_handwriten_17_EN_csv.txt`;
- reasoning: disabled (`reasoning.effort=none`);
- image detail: `high`.

It is the only tested configuration that satisfies the latency and price gates while keeping 14 of
16 benchmark images within 0–2 digit errors on every one of three complete runs. Images 28 and 30
remain outside the quality gate, so this is a production candidate with a documented quality
exception, not a claim that the final accuracy target has already been met.

## Stable 48-call result

Gemini 3 Flash + prompt v17, 16 images × 3:

| Metric                   |              Result |
| ------------------------ | ------------------: |
| Successful calls         |             48 / 48 |
| p50 total                |             2.277 s |
| p95 total                |             3.034 s |
| Maximum total            |             4.966 s |
| p50 TTFB                 |             1.827 s |
| p95 TTFB                 |             2.506 s |
| Retries                  |                   0 |
| 429 responses            |                   0 |
| Retry rate               |                  0% |
| Mean real cost           |     $0.001141/image |
| Maximum real cost        |     $0.001434/image |
| Images within 0–2 errors | 14 / 16 in each run |
| Exact images             |           10, 9, 10 |
| Total digit errors       |          19, 27, 19 |

The second run's quality difference came mainly from image 30. The same two images failed the 0–2
gate in every run:

- image 28: one cancelled row is still returned, plus one ambiguous digit;
- image 30: the main list is selected correctly, but several heavily ambiguous handwritten digits
  remain wrong.

Prompt v17 removed ten false rows from the drawing at the right side of image 30 compared with
prompt v16. `detail=high`, a manually isolated/upscaled main-list crop, and prompt v18 did not
improve the two remaining failures.

## Provider comparison

Results use the same 16-image ground truth. Where noted, raw OCR output was rescored after the
current deterministic CSV normalizer.

| Configuration                          | Quality                                         | Latency                               | Cost conclusion                  |
| -------------------------------------- | ----------------------------------------------- | ------------------------------------- | -------------------------------- |
| Gemini 3 Flash + v17                   | 14/16 within 0–2 on all 3 runs; 19/27/19 errors | p50 2.277 s, p95 3.034 s, max 4.966 s | measured mean $0.001141/image    |
| Mistral OCR 4 raw + current normalizer | 12/16 within 0–2; 59 errors                     | p50 1.024 s, p95/max 2.069 s          | $0.004/page                      |
| Mistral OCR 3 annotation + v16         | 7/16 within 0–2; 81 errors                      | p50 1.689 s, p95/max 3.600 s          | $0.002/page, $0.001 Batch        |
| Qwen3.6 Flash + v16, no reasoning      | 6/16 within 0–2; 69 errors                      | p50 2.988 s, p95/max 5.354 s          | measured mean $0.000508/image    |
| GLM-OCR + current normalizer           | 8/16 within 0–2; 269 errors                     | p50 2.382 s, p95/max 3.096 s          | very cheap, insufficient quality |
| Mistral Small 4 + v17                  | 0/4 hard images within 0–2                      | p50 1.784 s, max 2.612 s              | rejected: most rows were omitted |
| Qwen3 VL 235B + v16                    | 1/4 hard images within 0–2                      | p50 5.123 s, max 6.157 s              | rejected on quality and latency  |

Mistral OCR's annotation prompt is applied to OCR-produced Markdown. It can structure the result but
cannot recover a digit already misread by the OCR stage. For this dataset, a direct VLM reading the
original image performed better than OCR followed by annotation.

## Production gates

Required:

- at most 1–2 erroneous digits per image;
- target p50 no more than 3 s;
- target p95 no more than 5 s, hard ceiling 7 s;
- retry rate no more than 1%;
- reasoning disabled;
- each benchmark image run at least three times.

Gemini 3 Flash passes the latency, retry, and cost gates. It does not yet pass the per-image quality
gate because of images 28 and 30.

## Recommended next quality step

Do not keep lengthening the prompt. Add a review/fallback state for structurally ambiguous images,
detected without ground truth by signals such as:

- cancelled or overwritten rows;
- disagreement in row count between two independent reads;
- incomplete/correction fragments inside the selected list;
- materially different repeated values across reads.

For ordinary images, use one Gemini 3 Flash call with v17. Route only ambiguous images to a second
read or manual confirmation. This preserves the measured normal-case cost and latency instead of
paying for a two-provider ensemble on every image.

Raw reports are stored under:

`promt_task/benchmark_results/gemini_3_flash_preview_full_p17_2026-07-19`.
